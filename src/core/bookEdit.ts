import { invoke } from '@tauri-apps/api/core'
import { save } from '@tauri-apps/plugin-dialog'
import { formatLanguageMap, makeHtmlFromFile, openEpubInTauri, releaseOpenedFile, type FoliateBook } from './reader'
import { existingDerivedEpub, saveDerivedEpub } from './derivedEpub'
import { makeTxtEpubFile } from './txt'
import { makeBook } from 'foliate-js/view.js'

export interface EditableImage {
  key: string
  data: Uint8Array<ArrayBuffer>
  mime: string
  fileName: string
}

export interface EditableChapter {
  title: string
  text: string
  html: string
  isVolume: boolean
  level: number
  images: string[]
  section?: number
  href?: string
  anchor?: string
  sourceHref?: string
}

export interface EditableDocument {
  title: string
  author: string
  language: string
  chapters: EditableChapter[]
  images: Record<string, EditableImage>
  readOnlyReason: string
}

export interface ExportOptions {
  includeMetadata: boolean
  emptyLineAsParagraph: boolean
  chapterBreakMode: 'chapter' | 'blank'
  linePrefix: string
}

export const DEFAULT_EXPORT_OPTIONS: ExportOptions = {
  includeMetadata: true,
  emptyLineAsParagraph: true,
  chapterBreakMode: 'chapter',
  linePrefix: '',
}

export const EXPORT_FORMATS = [
  { value: 'txt', label: 'TXT 纯文本', ext: 'txt' },
  { value: 'epub', label: 'EPUB 电子书', ext: 'epub' },
] as const

export type ExportFormat = 'txt' | 'epub'

const cleanText = (value: string | null | undefined): string =>
  (value ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

function isPlaceholderTitle(text: string): boolean {
  const value = cleanText(text)
  if (!value) return true
  if (value.toLowerCase().indexOf('this page contains') === 0) return true
  if (/^\d+$/.test(value)) return true
  if (/^第\s*\d+\s*页$/.test(value)) return true
  if (/^page\s*\d+$/i.test(value)) return true
  let letters = 0
  for (const ch of value) {
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch.charCodeAt(0) >= 0x4e00) letters += 1
  }
  return letters === 0
}

function firstHeading(doc: Document): string {
  for (const el of Array.from(doc.querySelectorAll('h1, h2, h3, h4, h5, h6')) as HTMLElement[]) {
    const text = cleanText(el.textContent)
    if (text && !isPlaceholderTitle(text)) return text
  }
  const title = cleanText(doc.querySelector('title')?.textContent)
  if (title && !isPlaceholderTitle(title)) return title
  return ''
}

function isVolumeHeading(text: string): boolean {
  return /第[ \u3000]*[零〇一二两兩三四五六七八九十百千0-9][^\n]{0,20}(卷|本|册|冊|部)/.test(text) || /\b(Part|Volume|Book)\b/i.test(text)
}

interface TocNode {
  label?: string
  href?: string
  subitems?: TocNode[] | null
}

const safeDecode = (value: string): string => {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function normalizeHref(href: string): string {
  const noFragment = href.split('#')[0]
  let value = noFragment.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\//, '')
  try {
    value = decodeURI(value)
  } catch {
    value = noFragment
  }
  return value.toLowerCase()
}

function normalizeHrefPath(href: string): string {
  return normalizeHref(href).split('/').pop() ?? ''
}

function buildTocLevelMap(toc: unknown): Map<string, number> {
  const map = new Map<string, number>()
  const walk = (items: TocNode[] | null | undefined, depth: number) => {
    if (!items) return
    for (const item of items) {
      if (item.href) {
        const key = normalizeHrefPath(item.href)
        if (key && !map.has(key)) map.set(key, depth)
      }
      if (item.subitems?.length) walk(item.subitems, depth + 1)
    }
  }
  walk(toc as TocNode[] | null | undefined, 1)
  return map
}

function buildTocAnchorMap(toc: unknown): Map<string, string> {
  const map = new Map<string, string>()
  const walk = (items: TocNode[] | null | undefined) => {
    if (!items) return
    for (const item of items) {
      if (item.href && item.href.indexOf('#') >= 0) {
        const key = normalizeHrefPath(item.href)
        const anchor = item.href.split('#')[1] ?? ''
        if (key && anchor && !map.has(key)) map.set(key, anchor)
      }
      if (item.subitems?.length) walk(item.subitems)
    }
  }
  walk(toc as TocNode[] | null | undefined)
  return map
}

function buildTocLabelMap(toc: unknown): Map<string, string> {
  const map = new Map<string, string>()
  const walk = (items: TocNode[] | null | undefined) => {
    if (!items) return
    for (const item of items) {
      const label = formatLanguageMap(item.label).trim()
      if (item.href && label) {
        const key = normalizeHrefPath(item.href)
        if (key && !map.has(key)) map.set(key, label)
      }
      if (item.subitems?.length) walk(item.subitems)
    }
  }
  walk(toc as TocNode[] | null | undefined)
  return map
}

async function resolveToc(toc: unknown): Promise<unknown> {
  if (toc && typeof (toc as Promise<unknown>).then === 'function') {
    try {
      return await (toc as Promise<unknown>)
    } catch {
      return null
    }
  }
  return toc
}

function resolveChapterLevel(href: string, levels: Map<string, number>, isVolume: boolean): number {
  if (href) {
    const key = normalizeHrefPath(href)
    const level = levels.get(key)
    if (level) return level
  }
  return isVolume ? 1 : 2
}

interface OrderedTocNode {
  label: string
  depth: number
}

function collectTocByOrder(toc: unknown): OrderedTocNode[] {
  const out: OrderedTocNode[] = []
  const walk = (items: TocNode[] | null | undefined, depth: number) => {
    if (!items) return
    for (const item of items) {
      const label = formatLanguageMap(item.label).trim()
      if (label) out.push({ label, depth })
      if (item.subitems?.length) walk(item.subitems, depth + 1)
    }
  }
  walk(toc as TocNode[] | null | undefined, 1)
  return out
}

function collectTocHrefsByOrder(toc: unknown): string[] {
  const out: string[] = []
  const walk = (items: TocNode[] | null | undefined) => {
    if (!items) return
    for (const item of items) {
      const label = formatLanguageMap(item.label).trim()
      if (label) out.push(item.href ?? '')
      if (item.subitems?.length) walk(item.subitems)
    }
  }
  walk(toc as TocNode[] | null | undefined)
  return out
}

function tocToSections(
  nodes: OrderedTocNode[],
  sectionOf: (index: number) => number | undefined,
  total: number,
): Map<number, OrderedTocNode> | null {
  if (!nodes.length || !total) return null
  const base = sectionOf(0) ?? 0
  const map = new Map<number, OrderedTocNode>()
  const lastSection = Math.max(total - 1, 0)
  for (let i = 0; i < nodes.length; i++) {
    const raw = sectionOf(i)
    if (typeof raw !== 'number' || !Number.isFinite(raw)) break
    let section = raw - base
    if (section >= lastSection) section = lastSection
    if (section < 0 || section >= total) continue
    if (!map.has(section)) map.set(section, nodes[i])
  }
  return map.size ? map : null
}

﻿﻿function buildNcxNavPoints(chapters: EditableChapter[], chapterIds: string[]): string {
  const lines: string[] = []
  let order = 0
  let open = 0
  let navId = 0
  chapters.forEach((chapter, i) => {
    const baseId = (chapterIds[i] ?? "chapter" + (i + 1)) + ".xhtml"
    const src = baseId + (chapter.anchor ? "#" + chapter.anchor : "")
    const label = chapter.title || String(i + 1)
    const rawLevel = Math.max(1, chapter.level || 1)
    const level = rawLevel > open + 1 ? open + 1 : rawLevel
    order += 1
    navId += 1
    if (open > 0) {
      const closes = open - level + 1
      for (let c = 0; c < closes && open > 0; c++) {
        lines.push("</navPoint>")
        open -= 1
      }
    }
    lines.push("<navPoint id=\"navPoint-" + navId + "\" playOrder=\"" + order + "\"><navLabel><text>" + escapeXml(label) + "</text></navLabel><content src=\"" + src + "\"/>")
    open += 1
  })
  while (open > 0) {
    lines.push("</navPoint>")
    open -= 1
  }
  return lines.join("\n")
}

const IMAGE_TOKEN = /\[\[IMG:([^\]]+)\]\]/g

const MIME_BY_IMAGE_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  tif: 'image/tiff',
  tiff: 'image/tiff',
}

function imageMimeByName(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  return MIME_BY_IMAGE_EXT[ext] ?? 'application/octet-stream'
}

type ZipEntryLike = { filename: string; getData?: (writer: unknown) => Promise<unknown> }

async function readZipImages(file: File): Promise<Map<string, EditableImage>> {
  const result = new Map<string, EditableImage>()
  try {
    const { configure, ZipReader, BlobReader, Uint8ArrayWriter } = await import('@zip.js/zip.js')
    configure({ useWebWorkers: false, useCompressionStream: false })
    const reader = new ZipReader(new BlobReader(file))
    const entries = (await reader.getEntries()) as ZipEntryLike[]
    for (const entry of entries) {
      if (!entry.filename || typeof entry.getData !== 'function') continue
      const mime = imageMimeByName(entry.filename)
      if (!mime.startsWith('image/')) continue
      const raw = (await entry.getData(new Uint8ArrayWriter())) as Uint8Array<ArrayBuffer>
      const key = entry.filename.replace(/\\/g, '/')
      result.set(key, { key, data: raw, mime, fileName: entry.filename.split(/[\\/]/).pop() ?? key })
    }
    await reader.close()
  } catch {
    return result
  }
  return result
}

function resolveSectionHref(href: string, base: string): string {
  if (!href) return ''
  try {
    const url = new URL(href, 'https://local/' + base.replace(/^\/+/, '').replace(/\\/g, '/'))
    return decodeURI(url.pathname.replace(/^\/+/, ''))
  } catch {
    return href
  }
}

const HTML_BLOCK_TAGS = new Set(['p', 'div', 'section', 'article', 'main', 'aside', 'blockquote', 'pre', 'figure', 'figcaption', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'footer', 'nav', 'address'])

const HTML_INLINE_STYLE: Record<string, string> = {
  b: 'strong',
  strong: 'strong',
  i: 'em',
  em: 'em',
  u: 'u',
  s: 's',
  del: 's',
  mark: 'mark',
  sup: 'sup',
  sub: 'sub',
}

const escapeHtmlText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function escapeHtmlAttr(s: string): string {
  return escapeHtmlText(s)
}

function extractImagesFromDoc(doc: Document, sectionHref: string, zipImages: Map<string, EditableImage>, images: Record<string, EditableImage>): { text: string; html: string; imageKeys: string[] } {
  const imageKeys: string[] = []
  const body = doc.body
  if (!body) return { text: '', html: '', imageKeys: [] }

  const findImage = (el: Element): EditableImage | undefined => {
    const src = el.getAttribute('src') || el.getAttribute('data-src') || ''
    const found = zipImages.get(resolveSectionHref(src, sectionHref)) ?? zipImages.get(src)
    if (found && !(found.key in images)) images[found.key] = found
    return found
  }

  const htmlParts: string[] = []
  const textParts: string[] = []

  function walk(node: Node): void {
    if (node.nodeType === Node.TEXT_NODE) {
      const raw = node.nodeValue ?? ''
      const value = raw.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ')
      if (!value.trim()) {
        if (value && /^\s$/.test(value)) {
          htmlParts.push(' ')
          textParts.push(' ')
        }
        return
      }
      htmlParts.push(escapeHtmlText(raw.replace(/\u00a0/g, ' ').replace(/[ \t]{2,}/g, ' ')))
      textParts.push(value)
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as Element
    const tag = el.tagName.toLowerCase()
    if (tag === 'script' || tag === 'style' || tag === 'template') return
    if (tag === 'br') {
      htmlParts.push('<br/>')
      textParts.push('\n')
      return
    }
    if (tag === 'img') {
      const found = findImage(el)
      if (found) {
        imageKeys.push(found.key)
        htmlParts.push(`<img data-img-key="${escapeHtmlAttr(found.key)}" alt=""/>`)
        textParts.push(`\n[[IMG:${found.key}]]\n`)
      }
      return
    }
    const block = HTML_BLOCK_TAGS.has(tag)
    if (block) {
      const elId = el.getAttribute('id')
      const headingTag = /^h[1-6]$/.test(tag) ? tag : 'p'
      const idAttr = elId ? ' id="' + escapeHtmlAttr(elId) + '"' : ''
      htmlParts.push('<' + headingTag + idAttr + '>')
      textParts.push('\n')
    }
    const inlineStyle = HTML_INLINE_STYLE[tag]
    if (inlineStyle) {
      htmlParts.push(`<${inlineStyle}>`)
    }
    for (const child of Array.from(el.childNodes)) walk(child)
    if (inlineStyle) {
      htmlParts.push(`</${inlineStyle}>`)
    }
    if (block) {
      const headingTag = /^h[1-6]$/.test(tag) ? tag : 'p'
      htmlParts.push('</' + headingTag + '>')
      textParts.push('\n')
    }
  }

  for (const child of Array.from(body.childNodes)) walk(child)

  let text = textParts.join('')
  text = text
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')

  let html = htmlParts.join('')
  html = html
    .replace(/<p>\s*<\/p>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()

  return { text: text.trim(), html, imageKeys: Array.from(new Set(imageKeys)) }
}

export function isTxtSource(fileName: string): boolean {
  return /\.txt$/i.test(fileName)
}

export async function buildEditableSourceFile(file: File, fileName: string): Promise<File> {
  return isTxtSource(fileName) ? await makeTxtEpubFile(file, fileName) : file
}

async function loadDerivedEpubBytes(source: string): Promise<File | null> {
  const cachedPath = await existingDerivedEpub(source)
  if (!cachedPath) return null
  const token = `derived-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  try {
    const file = await openEpubInTauri(cachedPath, token)
    return file
  } catch {
    return null
  } finally {
    releaseOpenedFile(token)
  }
}

export async function extractEditableDocument(path: string): Promise<EditableDocument> {
  const fileName = path.split(/[\\/]/).pop() ?? path
  const fallbackTitle = fileName.replace(/\.[^.]+$/, '')
  const token = `edit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const file = await openEpubInTauri(path, token)
  const chapters: EditableChapter[] = []
  let readOnlyReason = ''
  let title = ''
  let author = ''
  let language = ''
  const images: Record<string, EditableImage> = {}

  try {
    const lower = fileName.toLowerCase()
    if (/\.(pdf|cbz|mobi|azw3?|fbz)$/.test(lower)) {
      readOnlyReason = '该格式为版式 / 容器型书籍，暂不支持编辑正文'
    }
    const zipImages = await readZipImages(file)
    const derived = isTxtSource(fileName) ? await loadDerivedEpubBytes(path) : null
    const sourceFile = derived ?? (await buildEditableSourceFile(file, fileName))
    const book = (lower.endsWith('.html') || lower.endsWith('.htm') ? await makeHtmlFromFile(file) : await makeBook(sourceFile)) as FoliateBook

    title = formatLanguageMap(book.metadata?.title)
    author = formatLanguageMap(book.metadata?.author)
    language = String(book.metadata?.language ?? '').trim()

    const sections = book.sections ?? []
    const resolvedToc = await resolveToc(book.toc)
    const tocLevels = buildTocLevelMap(resolvedToc)
    const tocLabels = buildTocLabelMap(resolvedToc)
    const tocAnchors = buildTocAnchorMap(resolvedToc)
    const hrefs = collectTocHrefsByOrder(resolvedToc)
    const orderedToc = collectTocByOrder(resolvedToc)
    const resolveHref = (book as unknown as {
      resolveHref?: (href: string) => { index?: number } | null
    } | null)?.resolveHref
    const orderedTitleMap = resolveHref && hrefs.length === orderedToc.length
      ? tocToSections(
          orderedToc,
          (i) => {
            const href = hrefs[i]
            if (!href) return undefined
            try {
              const index = resolveHref.call(book, href)?.index
              return typeof index === 'number' ? index : undefined
            } catch {
              return undefined
            }
          },
          sections.length,
        )
      : null

﻿    const resolveIndex = (href: string): number | undefined => {
      if (!href) return undefined
      try {
        const index = resolveHref?.call(book, href)?.index
        return typeof index === 'number' && index >= 0 ? index : undefined
      } catch {
        return undefined
      }
    }

    const pushChapter = (
      titleText: string,
      sectionIndex: number,
      doc: Document,
      anchor?: string,
      depth?: number,
      sourceHref?: string,
    ) => {
      const section = sections[sectionIndex]
      const sectionHref = (typeof section?.id === 'string' ? section.id : sourceHref) ?? ''
      const sectionKey = normalizeHrefPath(sectionHref)
      const heading = firstHeading(doc)
      const finalTitle = titleText || heading || `${chapters.length + 1}`
      const extracted = extractImagesFromDoc(doc, sectionHref, zipImages, images)
      if (!extracted.text && !extracted.imageKeys.length) return false
      const isVolume = isVolumeHeading(finalTitle)
      chapters.push({
        title: finalTitle,
        text: extracted.text,
        html: extracted.html,
        isVolume,
        level: depth ?? resolveChapterLevel(sectionHref, tocLevels, isVolume),
        images: extracted.imageKeys,
        section: sectionIndex,
        href: sectionKey,
        anchor: anchor || (sectionKey ? tocAnchors.get(sectionKey) : undefined),
        sourceHref: sourceHref || sectionHref,
      })
      return true
    }

    const docCache = new Map<number, Document | null>()
    const loadDoc = async (sectionIndex: number): Promise<Document | null> => {
      if (docCache.has(sectionIndex)) return docCache.get(sectionIndex) ?? null
      const section = sections[sectionIndex]
      let doc: Document | null = null
      if (section && typeof section.createDocument === 'function') {
        try {
          doc = (await section.createDocument()) ?? null
        } catch {
          doc = null
        }
      }
      docCache.set(sectionIndex, doc)
      return doc
    }

    const tocNodeList = resolvedToc as TocNode[] | null | undefined
    let tocChapterCount = 0
    if (Array.isArray(tocNodeList) && tocNodeList.length) {
      const visitedDocs = new Set<number>()
      const walkToc = async (items: TocNode[], depth: number) => {
        for (const item of items) {
          const href = item.href ? String(item.href) : ''
          if (href) {
            const index = resolveIndex(href)
            if (index !== undefined) {
              const doc = await loadDoc(index)
              if (doc) {
                const rawAnchor = href.split('#')[1]
                const anchor = rawAnchor ? safeDecode(rawAnchor) : undefined
                const label = formatLanguageMap(item.label).trim()
                const isNewDoc = !visitedDocs.has(index)
                visitedDocs.add(index)
                const ok = pushChapter(
                  label,
                  index,
                  doc,
                  isNewDoc ? anchor : (anchor ?? undefined),
                  depth,
                  href,
                )
                if (ok) tocChapterCount += 1
              }
            }
          }
          if (item.subitems?.length) await walkToc(item.subitems, depth + 1)
        }
      }
      await walkToc(tocNodeList, 1)
    }

    if (!tocChapterCount) {
      for (let sectionIndex = 0; sectionIndex < sections.length; sectionIndex++) {
        const doc = await loadDoc(sectionIndex)
        if (!doc) continue
        const sectionHref = typeof sections[sectionIndex]?.id === 'string' ? (sections[sectionIndex]!.id as string) : ''
        const sectionKey = normalizeHrefPath(sectionHref)
        const tocLabel = tocLabels.get(sectionKey)
        const orderedLabel = orderedTitleMap?.get(sectionIndex)?.label
        const orderedDepth = orderedTitleMap?.get(sectionIndex)?.depth
        pushChapter(tocLabel || orderedLabel || '', sectionIndex, doc, undefined, orderedDepth, sectionHref)
      }
    }

    if (!chapters.length && !readOnlyReason) readOnlyReason = '未能从该书籍中提取出可编辑的正文'
  } catch (e) {
    readOnlyReason = readOnlyReason || `解析失败：${(e as Error)?.message ?? e}`
  } finally {
    await releaseOpenedFile(token)
  }

  return {
    title: title || fallbackTitle,
    author: author || '',
    language: language || '',
    chapters,
    images,
    readOnlyReason,
  }
}

function normalizeText(text: string): string[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\u00a0/g, ' ').replace(/\s+$/g, ''))
}

function imageDisplayName(doc: EditableDocument, key: string): string {
  const img = doc.images[key]
  return img?.fileName ?? key.split('/').pop() ?? key
}

function replaceImageTokensForText(doc: EditableDocument, raw: string): string {
  return raw.replace(new RegExp(IMAGE_TOKEN.source, 'g'), (_full, key: string) => `【图片：${imageDisplayName(doc, key)}】`)
}

export function chapterHtmlToText(chapter: EditableChapter): string {
  const root = document.createElement('div')
  root.innerHTML = chapter.html || escapeHtmlText(chapter.text || '')
  const imgs = Array.from(root.querySelectorAll('img'))
  for (const img of imgs) {
    const key = img.getAttribute('data-img-key') || ''
    img.replaceWith(document.createTextNode(`\n[[IMG:${key}]]\n`))
  }
  const raw = (root.textContent ?? '').replace(/\u00a0/g, ' ')
  return raw
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function chapterSourceText(chapter: EditableChapter): string {
  return chapter.html ? chapterHtmlToText(chapter) : chapter.text
}

export function buildText(doc: EditableDocument, options: ExportOptions, imageStyle: 'label' | 'blank' = 'label'): string {
  const out: string[] = []
  if (options.includeMetadata) {
    if (doc.title) out.push(doc.title)
    if (doc.author) out.push(`作者：${doc.author}`)
    if (out.length) out.push('')
  }
  const prefix = options.linePrefix ?? ''
  doc.chapters.forEach((chapter, index) => {
    if (chapter.title) {
      if (index > 0 || out.length) out.push('')
      out.push(prefix + chapter.title)
      out.push('')
    }
    const source = imageStyle === 'blank' ? '' : replaceImageTokensForText(doc, chapterSourceText(chapter))
    const paragraphs = normalizeText(source).map((line) => line.trim())
    const body: string[] = []
    for (const line of paragraphs) {
      if (!line) {
        if (options.emptyLineAsParagraph) body.push('')
        continue
      }
      body.push(prefix + line)
    }
    while (body.length && !body[body.length - 1]) body.pop()
    out.push(...body)
  })
  return `${out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()}\n`
}

export function buildMarkdown(doc: EditableDocument, options: ExportOptions): string {
  const out: string[] = []
  if (options.includeMetadata) {
    if (doc.title) out.push(`# ${doc.title}`)
    if (doc.author) out.push(``, `> 作者：${doc.author}`)
    if (out.length) out.push('')
  }
  doc.chapters.forEach((chapter) => {
    if (chapter.title) out.push('', `## ${chapter.title}`, '')
    const source = replaceImageTokensForText(doc, chapterSourceText(chapter))
    const lines = normalizeText(source)
    let previousBlank = false
    for (const raw of lines) {
      const line = raw.trim()
      if (!line) {
        if (options.emptyLineAsParagraph && !previousBlank) out.push('')
        previousBlank = true
        continue
      }
      if (line.includes('【图片：')) {
        out.push(line)
      } else {
        out.push(`${options.linePrefix}${line}`)
      }
      previousBlank = false
    }
  })
  return `${out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()}\n`
}

const escapeXml = escapeHtmlText

function imageFileName(index: number, image: EditableImage | undefined): string {
  const ext = image ? imageMimeToExt(image.mime) : 'jpg'
  return `image${index}.${ext}`
}

function imageMimeToExt(mime: string): string {
  const map: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/bmp': 'bmp',
    'image/svg+xml': 'svg',
    'image/tiff': 'tiff',
  }
  return map[mime] ?? 'jpg'
}

function renderChapterHtml(chapter: EditableChapter, options: ExportOptions, imageSrc: (key: string) => string): string {
  const root = document.createElement('div')
  root.innerHTML = chapter.html || escapeHtmlText(chapter.text || '')
  const imgs = Array.from(root.querySelectorAll('img'))
  for (const img of imgs) {
    const key = img.getAttribute('data-img-key') || ''
    if (!key) {
      img.remove()
      continue
    }
    const src = imageSrc(key)
    if (!src) {
      img.remove()
      continue
    }
    img.setAttribute('src', src)
    img.removeAttribute('data-img-key')
    img.setAttribute('alt', '')
    img.setAttribute('class', 'book-image')
  }
  if (chapter.anchor) {
    const hasAnchor = root.querySelector('#' + CSS.escape(chapter.anchor))
    if (!hasAnchor) {
      const first = root.firstElementChild
      if (first) {
        first.setAttribute('id', chapter.anchor)
      } else {
        const span = document.createElement('span')
        span.setAttribute('id', chapter.anchor)
        root.insertBefore(span, root.firstChild)
      }
    }
  }
  const prefix = options.linePrefix ? escapeHtmlText(options.linePrefix) : ''
  const nodes = Array.from(root.childNodes)
  if (!prefix) return root.innerHTML
  for (const node of nodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      if ((node.nodeValue ?? '').trim()) node.nodeValue = prefix + (node.nodeValue ?? '')
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const first = firstTextNode(node as Element)
      if (first) first.nodeValue = prefix + (first.nodeValue ?? '')
    }
  }
  return root.innerHTML
}

function firstTextNode(el: Element): Text | null {
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE && (child.nodeValue ?? '').trim()) return child as Text
    if (child.nodeType === Node.ELEMENT_NODE) {
      const found = firstTextNode(child as Element)
      if (found) return found
    }
  }
  return null
}

export function buildHtml(doc: EditableDocument, options: ExportOptions): string {
  const resolveSrc = (key: string) => {
    const keys = Object.keys(doc.images)
    return `images/${imageFileName(keys.indexOf(key) + 1, doc.images[key])}`
  }
  const metadata = options.includeMetadata ? `<h1>${escapeHtmlText(doc.title)}</h1>${doc.author ? `<p class="author">${escapeHtmlText(doc.author)}</p>` : ''}` : ''
  const chapters = doc.chapters.map((chapter) => `<div class="chapter">${chapter.title ? `<h2>${escapeHtmlText(chapter.title)}</h2>` : ''}${renderChapterHtml(chapter, options, resolveSrc)}</div>`).join('\n')
  const lang = doc.language || 'zh'
  const css = 'body{max-width:42em;margin:2em auto;padding:0 1em;line-height:1.8;font-family:Georgia,"Songti SC",serif;}' + '.chapter{margin-top:2em;}h1,h2{line-height:1.4;}p{text-indent:2em;margin:.8em 0;}' + '.book-image{display:block;text-align:center;margin:1em auto;max-width:100%;height:auto;}'
  return '<!DOCTYPE html>\n<html lang="' + lang + '"><head><meta charset="utf-8"/>' + `<title>${escapeHtmlText(doc.title)}</title>` + `<style>${css}</style></head><body>` + metadata + chapters + '</body></html>\n'
}

async function createEpubWithImages(doc: EditableDocument, options: ExportOptions): Promise<Blob> {
  const { configure } = await import('@zip.js/zip.js')
  configure({ useWebWorkers: false, useCompressionStream: false })
  const { BlobWriter, TextReader, Uint8ArrayReader, ZipWriter } = await import('@zip.js/zip.js')
  const zipWriteOptions = { lastAccessDate: new Date(0), lastModDate: new Date(0) }
  const language = doc.language || 'zh'
  const title = doc.title || '未命名'
  const author = doc.author || ''

  const imageIndexes = new Map<string, { name: string; image: EditableImage }>()
  let counter = 0
  for (const key of Object.keys(doc.images)) {
    counter += 1
    imageIndexes.set(key, { name: imageFileName(counter, doc.images[key]), image: doc.images[key]! })
  }

  const zipWriter = new ZipWriter(new BlobWriter('application/epub+zip'), { extendedTimestamp: false })
  await zipWriter.add('mimetype', new TextReader('application/epub+zip'), { ...zipWriteOptions, level: 0 })

  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0">
  <rootfiles>
    <rootfile full-path="content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
  await zipWriter.add('META-INF/container.xml', new TextReader(containerXml), zipWriteOptions)

  const css = `body { line-height: 1.6; font-size: 1em; font-family: 'Arial', sans-serif; }
p { text-indent: 2em; margin: 0.4em 0; }
.book-image { display: block; text-align: center; margin: 1em auto; max-width: 100%; height: auto; page-break-inside: avoid; }`
  await zipWriter.add('OEBPS/style.css', new TextReader(css), zipWriteOptions)

﻿  const resolveSrc = (key: string) => imageIndexes.get(key)?.name ?? ''

  const chapterIds: string[] = []
  const fileBySource = new Map<string, string>()
  const writtenFiles = new Set<string>()
  for (let i = 0; i < doc.chapters.length; i++) {
    const chapter = doc.chapters[i]!
    const sourceKey = (chapter.sourceHref ?? chapter.href ?? '').split('#')[0]
    let id = fileBySource.get(sourceKey)
    if (!id) {
      const fromHref = (chapter.href ?? '').split('/').pop() ?? ''
      const baseName = fromHref.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_-]/g, '_') || `chapter${i + 1}`
      id = chapterIds.includes(baseName) ? `${baseName}_${i + 1}` : baseName
      chapterIds.push(id)
      if (sourceKey) fileBySource.set(sourceKey, id)
    }
    chapterIds[i] = id
    if (writtenFiles.has(id)) continue
    writtenFiles.add(id)
    const inner = renderChapterHtml(chapter, options, resolveSrc)
    const chapterTitle = escapeHtmlText(chapter.title || `${i + 1}`)
    const xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="${escapeHtmlText(language)}" xml:lang="${escapeHtmlText(language)}">
<head>
  <title>${chapterTitle}</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
${inner}
</body>
</html>`
    await zipWriter.add(`OEBPS/${id}.xhtml`, new TextReader(xhtml), zipWriteOptions)
  }

  const imageManifest: string[] = []
  for (const [key, info] of imageIndexes) {
    const id = `img-${escapeXml(key).replace(/[^A-Za-z0-9_-]/g, '_')}`
    imageManifest.push(`<item id="${id}" href="OEBPS/${info.name}" media-type="${info.image.mime}"/>`)
    await zipWriter.add(`OEBPS/${info.name}`, new Uint8ArrayReader(info.image.data), zipWriteOptions)
  }

  const bookId = 'urn:uuid:edited-' + Math.random().toString(36).slice(2)
  const navItems = buildNcxNavPoints(doc.chapters, chapterIds)
  const maxDepth = Math.max(1, ...doc.chapters.map((chapter) => chapter.level || 1))
  const tocNcx = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="${bookId}"/><meta name="dtb:depth" content="${maxDepth}"/><meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head>
  <docTitle><text>${escapeXml(title)}</text></docTitle>
  <docAuthor><text>${escapeXml(author)}</text></docAuthor>
  <navMap>
${navItems}
  </navMap>
</ncx>`
  await zipWriter.add('OEBPS/toc.ncx', new TextReader(tocNcx), zipWriteOptions)

  const uniqueIds = Array.from(new Set(chapterIds))
  const chapterManifest = uniqueIds.map((id, i) => `<item id="chap${i + 1}" href="OEBPS/${id}.xhtml" media-type="application/xhtml+xml"/>`).join('\n')
  const spine = uniqueIds.map((_, i) => `<itemref idref="chap${i + 1}"/>`).join('\n')
  const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="book-id" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:language>${escapeXml(language)}</dc:language>
    <dc:creator>${escapeXml(author)}</dc:creator>
    <dc:identifier id="book-id">${bookId}</dc:identifier>
  </metadata>
  <manifest>
${chapterManifest}
<item id="ncx" href="OEBPS/toc.ncx" media-type="application/x-dtbncx+xml"/>
<item id="css" href="OEBPS/style.css" media-type="text/css"/>
${imageManifest.join('\n')}
  </manifest>
  <spine toc="ncx">
${spine}
  </spine>
</package>`
  await zipWriter.add('content.opf', new TextReader(contentOpf), zipWriteOptions)

  return await zipWriter.close()
}

export async function saveBackEpub(doc: EditableDocument, options: ExportOptions, source: string): Promise<void> {
  const blob = await createEpubWithImages(doc, options)
  const bytes = new Uint8Array(await blob.arrayBuffer())
  if (isTxtSource(source)) {
    const written = await saveDerivedEpub(source, bytes)
    if (!written) throw new Error('无法写入缓存文件')
    return
  }
  await invoke('save_export_bytes', { path: source, bytes })
}

export async function exportBookText(doc: EditableDocument, options: ExportOptions, format: ExportFormat, derivedSource?: string): Promise<void> {
  const isEpub = format === 'epub'
  const meta = EXPORT_FORMATS.find((f) => f.value === format) ?? EXPORT_FORMATS[0]
  const baseName = (doc.title || '未命名').replace(/[\\/:*?"<>|]/g, '_')

  if (isEpub && derivedSource) {
    const blob = await createEpubWithImages(doc, options)
    const bytes = new Uint8Array(await blob.arrayBuffer())
    const written = await saveDerivedEpub(derivedSource, bytes)
    if (written) return
  }

  const target = await save({
    defaultPath: `${baseName}.${meta.ext}`,
    filters: [{ name: meta.label, extensions: [meta.ext] }],
  })
  if (!target) return

  if (isEpub) {
    const blob = await createEpubWithImages(doc, options)
    const bytes = new Uint8Array(await blob.arrayBuffer())
    await invoke('save_export_bytes', { path: target, bytes })
    return
  }

  await invoke('save_export_text', { path: target, content: buildText(doc, options, 'label') })
}

export async function importImageFile(file: File): Promise<EditableImage> {
  const mime = imageMimeByName(file.name) || file.type || 'image/png'
  const buffer = await file.arrayBuffer()
  const data = new Uint8Array(buffer) as Uint8Array<ArrayBuffer>
  const stamp = Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
  const ext = imageMimeToExt(mime)
  const key = `local/${stamp}.${ext}`
  const fileName = file.name
  return { key, data, mime, fileName }
}

export function listChapterImageKeys(chapter: EditableChapter): string[] {
  const re = new RegExp(IMAGE_TOKEN.source, 'g')
  const keys = chapterHtmlToText(chapter).match(re) ?? []
  return Array.from(new Set(keys.map((token) => token.slice(6, -2))))
}