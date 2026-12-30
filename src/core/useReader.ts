import { computed, ref, shallowRef } from 'vue'
import type { FoliateBook, RelocateDetail, View } from 'foliate-js/view.js'
import {
  chooseEpubFile,
  clipRendererScrollbars,
  applyRendererTheme,
  destroyView,
  formatLanguageMap,
  getRendererView,
  openEpubInTauri,
  makeHtmlFromFile,
  isHtmlPath,
  isPdfPath,
  readerCssFor,
  DEFAULT_READER_STYLE,
  readCfiFromDocument,
  releaseOpenedFile,
  rendererContents,
  rendererDirection,
  rendererDocuments,
  scrollRendererTo,
  setRendererCss,
  setRendererViewProvider,
  type ReaderStyle,
  type TocItem,
  type BookLike,
} from './reader'
import { buildWindowToken, readStoredBookId } from './windows'
import { cacheKeyOf, ensureBookCache, rebuildBookCache } from './bookCache'
import { createPdfRenderer, makePdfBook, type PdfRendererHandle } from './pdf'

export interface TocEntry {
  label: string
  href?: string
  depth: number
  key: number
  parentKey: number
  hasChildren: boolean
}

export const bookInfo = ref({ title: '', author: '', coverUrl: '' })
export const toc = ref<TocItem[]>([])
export const loading = ref(false)
export const error = ref('')
export const progress = ref(0)
export const relocateTick = ref(0)
export const locationLabel = ref('')
export const chapterLabel = ref('')
export const pageLabel = ref('')
export const percentLabel = ref('')
export const tocEntries = computed(() => {
  const out: TocEntry[] = []
  const walk = (items: TocItem[], depth: number, parentKey: number) => {
    for (const item of items) {
      const entry: TocEntry = {
        label: (item.label ?? '').trim() || '(无标题)',
        href: item.href,
        depth,
        key: out.length,
        parentKey,
        hasChildren: !!item.subitems?.length,
      }
      out.push(entry)
      if (item.subitems?.length) walk(item.subitems, depth + 1, entry.key)
    }
  }
  walk(toc.value, 0, -1)
  return out
})
export const activeTocKey = ref(-1)
export const viewRef = shallowRef<View | null>(null)
export const lastPath = ref(localStorage.getItem('hreader:last-path') ?? '')
export const scrollMode = ref(localStorage.getItem('hreader:scroll-mode') === 'scrolled')

export const pdfMode = ref(false)
let pdfRenderer: PdfRendererHandle | null = null
const pdfPath = ref('')

setRendererViewProvider(() => (pdfMode.value ? (pdfRenderer?.element as unknown as HTMLElement | null) : (viewRef.value as unknown as HTMLElement | null)))

const STYLE_KEY = 'hreader:reader-style'

function isDarkHex(hex: string) {
  const s = (hex || '').replace('#', '')
  const full =
    s.length === 3
      ? s
          .split('')
          .map((c) => c + c)
          .join('')
      : s
  const r = parseInt(full.slice(0, 2), 16) || 0
  const g = parseInt(full.slice(2, 4), 16) || 0
  const b = parseInt(full.slice(4, 6), 16) || 0
  return (r * 299 + g * 587 + b * 114) / 1000 < 128
}

function readSavedStyle(): ReaderStyle {
  try {
    const raw = localStorage.getItem(STYLE_KEY)
    if (!raw) return { ...DEFAULT_READER_STYLE }
    const parsed = JSON.parse(raw) as Partial<ReaderStyle> & { pageMargin?: number }
    const legacy = parsed.pageMargin
    const next: ReaderStyle = { ...DEFAULT_READER_STYLE, ...parsed }
    if (next.marginTop === undefined) next.marginTop = legacy ?? DEFAULT_READER_STYLE.marginTop
    if (next.marginLeft === undefined) next.marginLeft = legacy ?? DEFAULT_READER_STYLE.marginLeft
    if (parsed.themeMode === undefined) next.themeMode = isDarkHex(next.background) ? 'dark' : 'light'
    return next
  } catch {
    return { ...DEFAULT_READER_STYLE }
  }
}

export const readerStyle = ref<ReaderStyle>(readSavedStyle())

let viewResizeObserver: ResizeObserver | null = null
let reloadTimer: ReturnType<typeof setTimeout> | null = null
let reloadInFlight = false
let activeBookId = ''

export function setActiveBookId(id: string) {
  activeBookId = id
}

function applyColumns(renderer: unknown) {
  const el = renderer as HTMLElement | undefined | null
  if (!el) return
  if (!('render' in el)) return
  const st = readerStyle.value
  const host = (viewRef.value as unknown as HTMLElement | undefined)?.getBoundingClientRect()
  const box = el.getBoundingClientRect()
  const availH = host && host.height > 100 ? host.height : box.height
  const availW = host && host.width > 100 ? host.width : box.width
  const gapPct = Math.min(40, Math.max(0, (200 * st.marginLeft) / Math.max(200, availW)))
  let changed = false
  const forceSet = (k: string, v: string) => {
    if (el.getAttribute(k) === v) return
    el.setAttribute(k, v)
    changed = true
  }
  forceSet('max-column-count', String(scrollMode.value ? 1 : st.columns))
  forceSet('gap', `${Math.round(gapPct * 100) / 100}%`)
  forceSet('max-block-size', `${Math.max(200, Math.round(availH - st.marginTop * 2))}px`)
  forceSet('margin', `${st.marginTop}px`)
  if (!changed) return
  const r = el as unknown as { render?: () => void; scrollToAnchor?: unknown }
  if (typeof r.render === 'function') r.render()
}

function readDocBackground(el: HTMLElement | null | undefined): string | undefined {
  const renderer = el as unknown as {
    getContents?: () => { doc?: Document }[]
  } | null
  const doc = renderer?.getContents?.()?.[0]?.doc
  if (!doc?.body || !doc.defaultView) return undefined
  try {
    const bodyStyle = doc.defaultView.getComputedStyle(doc.body)
    const hasBody = bodyStyle.backgroundColor !== 'rgba(0, 0, 0, 0)' || bodyStyle.backgroundImage !== 'none'
    return hasBody ? bodyStyle.background : doc.defaultView.getComputedStyle(doc.documentElement).background
  } catch {
    return undefined
  }
}

function refreshRenderedBackground(el: HTMLElement | null | undefined) {
  const renderer = el as unknown as {
    docBackground?: string
    render?: () => void
  } | null
  if (!renderer) return
  const background = readDocBackground(el)
  if (background) renderer.docBackground = background
  renderer.render?.()
}

function applyReaderStyle() {
  if (!viewRef.value && !pdfMode.value) return
  if (pdfMode.value) {
    pdfRenderer?.setBackground(readerStyle.value.background)
    pdfRenderer?.setSnap(!scrollMode.value)
    return
  }
  const css = readerCssFor(scrollMode.value, readerStyle.value)
  setRendererCss(css)
  const view = viewRef.value
  if (!view) return
  const renderer = view.renderer as unknown as {
    setStyles?: (styles: string) => void
    render?: () => void
    getContents?: () => { doc?: Document }[]
  } | null
  const el = renderer as unknown as HTMLElement | null
  applyRendererTheme(el, readerStyle.value.background)
  applyRendererTheme(view as unknown as HTMLElement | null, readerStyle.value.background)
  refreshRenderedBackground(el)
  renderer?.setStyles?.(css)
  relayoutRenderer(renderer)
  applyColumns(renderer)
}

let relayoutSeq = 0

function relayoutRenderer(
  renderer: {
    render?: () => void
    getContents?: () => { doc?: Document }[]
  } | null,
) {
  if (!renderer?.render) return
  const fonts = renderer
    .getContents?.()
    ?.map((c) => c.doc?.fonts?.ready)
    .filter(Boolean) as Promise<unknown>[] | undefined
  const seq = ++relayoutSeq
  const run = () => {
    if (seq !== relayoutSeq) return
    renderer.render?.()
  }
  if (fonts && fonts.length) {
    Promise.allSettled(fonts).then(() => requestAnimationFrame(run))
  } else {
    requestAnimationFrame(run)
  }
}

export function setReaderStyle(patch: Partial<ReaderStyle>) {
  readerStyle.value = { ...readerStyle.value, ...patch }
  try {
    localStorage.setItem(STYLE_KEY, JSON.stringify(readerStyle.value))
  } catch {
    /* 存储失败时忽略 */
  }
  applyReaderStyle()
}

export function resetReaderStyle() {
  readerStyle.value = { ...DEFAULT_READER_STYLE }
  try {
    localStorage.setItem(STYLE_KEY, JSON.stringify(readerStyle.value))
  } catch {
    /* 存储失败时忽略 */
  }
  applyReaderStyle()
}

export function scheduleReloadCurrentBook(delay = 250) {
  if (!viewRef.value || reloadInFlight) return
  if (reloadTimer) clearTimeout(reloadTimer)
  reloadTimer = setTimeout(() => {
    reloadTimer = null
    void reloadCurrentBook()
  }, delay)
}

export async function rebuildAndReloadCurrentBook(delay = 200) {
  const path = lastPath.value
  const key = activeBookId || (path ? readStoredBookId(path) : '')
  if (path && key) await rebuildBookCache(path, cacheKeyOf(path, key))
  scheduleReloadCurrentBook(delay)
}

async function reloadCurrentBook() {
  const view = viewRef.value
  const host = view?.parentElement
  const path = lastPath.value
  if (!view || !host || !path || reloadInFlight) return
  const index = currentSectionIndex()
  const viewWithFractions = view as unknown as {
    getSectionFractions?: () => number[]
    goTo?: (target: unknown) => Promise<void>
    renderer?: { goTo?: (target: unknown) => Promise<void> }
  }
  const fractions = viewWithFractions.getSectionFractions?.() ?? []
  let anchorFraction: number | null = null
  if (index >= 0 && fractions.length) {
    const start = fractions[index] ?? 0
    const end = fractions[index + 1] ?? 1
    const span = end - start
    anchorFraction = index === fractions.length - 1 ? start : Math.min(1, Math.max(0, start + span * progress.value))
  }
  reloadInFlight = true
  try {
    const ok = await openBook(path, host, null, buildWindowToken('reader'), activeBookId)
    if (ok && anchorFraction !== null) {
      try {
        await viewRef.value?.goToFraction(anchorFraction)
      } catch {
        /* 定位失败时停留在书籍开头 */
      }
    }
  } finally {
    reloadInFlight = false
  }
}

const rememberPath = (path: string) => {
  lastPath.value = path
  localStorage.setItem('hreader:last-path', path)
}

const revokeCover = () => {
  if (bookInfo.value.coverUrl) URL.revokeObjectURL(bookInfo.value.coverUrl)
  bookInfo.value = { title: '', author: '', coverUrl: '' }
}

let programmaticTurns = 0
let autoFollowHold = 0
let manualTurnSeq = 0
// 最近一次「用户手动翻页」的时间戳。轮询（300ms）与事件之间存在时间差，
// 用它来判定本次页变化是否确由用户发起：用户刚手动翻过页时，
// 即便自动跟随的 programmaticTurns/autoFollowHold 尚未清零，也应认作手动。
let lastManualTurnAt = 0
let lastRelocatedPage = 0
let pageWatchTimer: ReturnType<typeof setInterval> | null = null
const pageChangeListeners = new Set<(page: number, programmatic: boolean) => void>()

export function onPageChange(fn: (page: number, programmatic: boolean) => void): () => void {
  pageChangeListeners.add(fn)
  return () => pageChangeListeners.delete(fn)
}

function emitPageChange(page: number) {
  if (page === lastRelocatedPage) return
  // 用户刚手动翻过页（800ms 内）时，优先认定为手动：
  // 轮询与事件有时间差，此刻 programmaticTurns/autoFollowHold 可能尚未清零，
  // 若只按它们判断，会把手动翻页误判成程序翻页，提示条就漏显示了。
  const recentManual = Date.now() - lastManualTurnAt < 800
  const programmatic = !recentManual && (programmaticTurns > 0 || autoFollowHold > 0)
  lastRelocatedPage = page
  for (const fn of pageChangeListeners) {
    try {
      fn(page, programmatic)
    } catch {
      /* 忽略回调异常 */
    }
  }
}

function watchPageChanges() {
  if (pageWatchTimer) return
  lastRelocatedPage = currentPageIndex()
  pageWatchTimer = setInterval(() => {
    if (!viewRef.value) return
    const r = getRendererView() as unknown as { scrolled?: boolean } | null
    if (r?.scrolled) {
      lastRelocatedPage = 0
      return
    }
    const page = currentPageIndex()
    if (page > 0) emitPageChange(page)
  }, 300)
}

function stopWatchPageChanges() {
  if (pageWatchTimer) {
    clearInterval(pageWatchTimer)
    pageWatchTimer = null
  }
}

function splitHref(href: string): { path: string; fragment: string } {
  const [rawPath = '', rawFragment = ''] = href.split('#')
  const decode = (v: string) => {
    try {
      return decodeURIComponent(v)
    } catch {
      return v
    }
  }
  return { path: decode(rawPath).trim(), fragment: decode(rawFragment).trim() }
}

function pathToSection(path: string): number {
  const book = viewRef.value?.book as unknown as {
    sections?: { id?: string | number }[]
    resources?: { spine?: { href?: string }[] }
  }
  if (!path) return -1
  const sections = book?.sections ?? []
  const spine = book?.resources?.spine ?? []
  for (let i = 0; i < spine.length; i++) {
    if (spine[i]?.href === path) return i
  }
  for (let i = 0; i < sections.length; i++) {
    if (sections[i]?.id != null && String(sections[i].id) === path) return i
  }
  return -1
}

interface TocAnchor {
  key: number
  section: number
  domId: string
  ordinal: number
}

function tocAnchors(): TocAnchor[] {
  const out: TocAnchor[] = []
  const book = viewRef.value?.book as unknown as {
    sections?: { id?: string | number }[]
    resolveHref?: (href: string) => { index?: number } | null
  }
  const sections = book?.sections ?? []
  let lastSection = -1
  let lastPath = ''
  const basePath = splitHref(tocEntries.value.find((e) => e.href)?.href ?? '').path

  for (const e of tocEntries.value) {
    if (!e.href) continue
    const raw = e.href.trim()
    const posMatch = raw.match(/filepos:([^\s#?]+)/i)
    if (posMatch) {
      const pos = posMatch[1]
      let section = lastSection
      let ordinal = Number(pos)
      const resolved = book?.resolveHref?.(`filepos:${pos}`) as { index?: number } | Promise<{ index?: number }> | null | undefined
      if (resolved && typeof resolved === 'object' && 'then' in resolved) {
        section = lastSection
      } else if (resolved && typeof resolved.index === 'number') {
        section = resolved.index
        lastSection = section
      }
      if (section < 0) section = 0
      lastSection = section
      if (!Number.isFinite(ordinal)) ordinal = out.length
      out.push({ key: e.key, section, domId: `filepos${pos}`, ordinal })
      continue
    }
    const { path, fragment } = splitHref(raw)
    if (!path && !fragment) continue
    const section = pathToSection(path || lastPath || basePath)
    if (section < 0) continue
    if (path) lastPath = path
    lastSection = section
    const domId = fragment || (sections[section]?.id != null ? `hreader-sec-${section}` : '')
    out.push({ key: e.key, section, domId, ordinal: -1 })
  }
  return out
}

function findFragmentElement(doc: Document, id: string): Element | null {
  if (!id) return null
  try {
    return doc.getElementById(id) ?? doc.querySelector(`[name="${CSS.escape(id)}"]`)
  } catch {
    return null
  }
}

function visibleAnchor(contents: { index: number; doc: Document }[]): Range | null {
  const renderer = getRendererView() as unknown as {
    page?: number
    pages?: number
    scrolled?: boolean
  } | null
  if (renderer?.scrolled) {
    for (const c of contents) {
      const body = c.doc.body
      if (!body) continue
      const blocks = Array.from(body.querySelectorAll('p, li, blockquote, h1, h2, h3, h4, h5, h6, div'))
      for (const el of blocks) {
        const rect = el.getBoundingClientRect()
        if (rect.height <= 0) continue
        if (rect.bottom > 60 && rect.top < window.innerHeight) {
          const r = c.doc.createRange()
          r.setStart(el, 0)
          r.setEnd(el, 0)
          return r
        }
      }
    }
    return null
  }
  return null
}

function tocKeyOfHref(href: string | undefined | null): number {
  if (!href) return -1
  const norm = (s: string) => s.trim().replace(/^\.?\//, '')
  const target = norm(href)
  for (const e of tocEntries.value) {
    if (!e.href) continue
    if (norm(e.href) === target) return e.key
    const pe = e.href.match(/filepos:([^\s#?]+)/i)
    const pt = href.match(/filepos:([^\s#?]+)/i)
    if (pe && pt && pe[1] === pt[1]) return e.key
    const ea = splitHref(e.href)
    const ta = splitHref(href)
    if ((ea.path || '') === (ta.path || '') && ea.fragment && ta.fragment && ea.fragment === ta.fragment) return e.key
  }
  return -1
}

let lastTocHref: string | null = null

function syncActiveToc(range: Range | null) {
  if (!tocEntries.value.length) {
    activeTocKey.value = -1
    return
  }

  const byHref = tocKeyOfHref(lastTocHref)
  if (byHref >= 0) {
    activeTocKey.value = byHref
    return
  }

  const contents = rendererContents()
  if (!contents.length) {
    activeTocKey.value = -1
    return
  }
  const anchors = tocAnchors()
  if (!anchors.length) return

  const active = contents.find((c) => {
    if (!range) return false
    try {
      return c.doc === range.startContainer.getRootNode()
    } catch {
      return false
    }
  })
  const cur = active ?? contents[0]
  const doc = cur.doc

  let best = -1
  for (const a of anchors) {
    if (a.section <= cur.index) best = a.key
    else break
  }
  for (const a of anchors) {
    if (a.section !== cur.index) continue
    const el = findFragmentElement(doc, a.domId)
    if (!el) continue
    if (!range) {
      best = a.key
      continue
    }
    try {
      if (range.comparePoint(el, 0) <= 0) best = a.key
      else break
    } catch {
      best = a.key
    }
  }
  if (best === -1) {
    for (const a of anchors) {
      if (a.section > cur.index) {
        best = a.key
        break
      }
    }
  }
  if (best === -1) best = anchors[anchors.length - 1].key
  activeTocKey.value = best
}

function pdfActiveTocKey(): number {
  const page = (pdfRenderer?.currentIndex() ?? 0) + 1
  let best = -1
  let bestPage = 0
  for (const entry of tocEntries.value) {
    const m = /^page:(\d+)/.exec(entry.href ?? '')
    if (!m) continue
    const target = Number(m[1])
    if (target <= page && target >= bestPage) {
      bestPage = target
      best = entry.key
    }
  }
  return best
}

export function refreshActiveToc() {
  if (pdfMode.value) {
    activeTocKey.value = pdfActiveTocKey()
    return
  }
  pendingRange = visibleAnchor(rendererContents()) ?? pendingRange
  syncActiveToc(pendingRange)
}

function onRelocate(e: Event) {
  const detail = (e as CustomEvent<RelocateDetail>).detail
  if (detail?.fraction != null) progress.value = detail.fraction
  const parts: string[] = []
  const tocLabel = detail?.tocItem?.label ?? detail?.label
  if (tocLabel) parts.push(tocLabel)
  if (detail?.pageItem?.label) parts.push(detail.pageItem.label)
  if (typeof detail?.fraction === 'number') parts.push(`${(detail.fraction * 100).toFixed(1)}%`)
  chapterLabel.value = tocLabel ?? ''
  pageLabel.value = detail?.pageItem?.label ?? ''
  percentLabel.value = typeof detail?.fraction === 'number' ? `${(detail.fraction * 100).toFixed(1)}%` : ''
  locationLabel.value = parts.join(' · ')
  const tocHref = detail?.tocItem?.href ?? null
  lastTocHref = tocHref
  pendingRange = detail?.range ?? visibleAnchor(rendererContents()) ?? pendingRange
  scheduleSyncActiveToc()
  relocateTick.value++
  if (activeBookId) {
    refreshBookmarkHighlights(activeBookId)
    refreshHighlightMarks(activeBookId)
  }
}

let pendingRange: Range | null = null
let activeTocTimer: ReturnType<typeof setTimeout> | null = null

function scheduleSyncActiveToc() {
  if (activeTocTimer) return
  activeTocTimer = setTimeout(() => {
    activeTocTimer = null
    syncActiveToc(pendingRange)
  }, 80)
}

let activeToken = ''

export async function closeBook() {
  if (viewResizeObserver) {
    viewResizeObserver.disconnect()
    viewResizeObserver = null
  }
  stopWatchPageChanges()
  destroyView(viewRef.value)
  viewRef.value = null
  if (pdfRenderer) {
    pdfRenderer.destroy()
    pdfRenderer = null
  }
  pdfMode.value = false
  pdfPath.value = ''
  if (activeToken) {
    void releaseOpenedFile(activeToken)
    activeToken = ''
  }
  programmaticTurns = 0
  lastRelocatedPage = 0
  revokeCover()
  toc.value = []
  progress.value = 0
  locationLabel.value = ''
  chapterLabel.value = ''
  pageLabel.value = ''
  percentLabel.value = ''
  error.value = ''
  activeTocKey.value = -1
  selectionPopup.value = { ...selectionPopup.value, visible: false, editing: false }
  selectionCtx = null
  pendingRange = null
  if (activeTocTimer) {
    clearTimeout(activeTocTimer)
    activeTocTimer = null
  }
  if (highlightTimer) {
    clearTimeout(highlightTimer)
    highlightTimer = null
  }
}

function applyFlow() {
  if (pdfMode.value) {
    pdfRenderer?.setSnap(!scrollMode.value)
    return
  }
  const renderer = viewRef.value?.renderer
  if (!renderer) return
  const el = renderer as unknown as HTMLElement
  el.setAttribute('flow', scrollMode.value ? 'scrolled' : 'paginated')
  applyColumns(el)
  setRendererCss(readerCssFor(scrollMode.value, readerStyle.value))
  clipRendererScrollbars(el)
}

export function setScrollMode(scrolled: boolean) {
  if (scrollMode.value === scrolled) return
  scrollMode.value = scrolled
  localStorage.setItem('hreader:scroll-mode', scrolled ? 'scrolled' : 'paginated')
  applyFlow()
}

export function toggleScrollMode() {
  setScrollMode(!scrollMode.value)
}

export async function openBook(path: string, host: HTMLElement, lastLocation: unknown = null, token: string = buildWindowToken('reader'), id: string = ''): Promise<boolean> {
  loading.value = true
  await closeBook()
  try {
    activeToken = token
    const cacheKey = id || readStoredBookId(path)
    const cachePath = cacheKey ? await ensureBookCache(path, cacheKeyOf(path, cacheKey)) : null
    let file: File
    if (cachePath) {
      const cacheToken = `cache-${token}`
      activeToken = cacheToken
      file = await openEpubInTauri(cachePath, cacheToken)
    } else {
      file = await openEpubInTauri(path, token)
    }
    if (isPdfPath(file.name)) {
      const ok = await openPdfBook(path, file, host, lastLocation)
      if (ok) rememberPath(path)
      return ok
    }
    const cssAtOpen = readerCssFor(scrollMode.value, readerStyle.value)

    const view = document.createElement('foliate-view') as unknown as View
    view.style.display = 'block'
    view.style.width = '100%'
    view.style.height = '100%'
    host.appendChild(view)
    viewRef.value = view

    if (viewResizeObserver) viewResizeObserver.disconnect()
    viewResizeObserver = new ResizeObserver(() => {
      const r = view.renderer
      if (r) applyColumns(r)
    })
    viewResizeObserver.observe(host)

    view.addEventListener('relocate', onRelocate)
    view.addEventListener('draw-annotation', onDrawAnnotation as EventListener)
    const htmlBook = isHtmlPath(file.name) ? await makeHtmlFromFile(file) : null
    await view.open((htmlBook ?? file) as File | Blob | string | BookLike)

    const initialRenderer = view.renderer as unknown as HTMLElement & {
      setStyles?: (styles: string) => void
    }
    initialRenderer.setAttribute('flow', scrollMode.value ? 'scrolled' : 'paginated')
    initialRenderer.setStyles?.(cssAtOpen)
    applyRendererTheme(view as unknown as HTMLElement | null, readerStyle.value.background)
    applyColumns(initialRenderer)

    if (view.isFixedLayout) error.value = '该书籍为固定版式（暂未渲染）'
    else applyFlow()

    clipRendererScrollbars(view.renderer as unknown as HTMLElement)
    installWheelTurn(view)
    installSelectionListeners()

    const book: FoliateBook | undefined = view.book
    bookInfo.value.title = formatLanguageMap(book?.metadata?.title) || '未命名书籍'
    bookInfo.value.author = formatLanguageMap(book?.metadata?.author) || ''
    toc.value = (book?.toc ?? []) as TocItem[]

    Promise.resolve(book?.getCover?.()).then((blob) => {
      if (blob instanceof Blob) bookInfo.value.coverUrl = URL.createObjectURL(blob)
    })

    await view.init({ lastLocation })
    watchPageChanges()
    rememberPath(path)
    if (activeBookId) refreshBookmarkHighlights(activeBookId)

    return true
  } catch (e) {
    error.value = String(e)
    return false
  } finally {
    loading.value = false
  }
}

async function openPdfBook(path: string, file: File, host: HTMLElement, lastLocation: unknown): Promise<boolean> {
  try {
    pdfMode.value = true
    pdfPath.value = path
    const renderer = createPdfRenderer(file, {
      background: readerStyle.value.background,
      snap: !scrollMode.value,
      onRelocate: ({ fraction, index }) => {
        progress.value = fraction
        const total = pdfRenderer?.totalPages() ?? 0
        const page = index + 1
        pageLabel.value = total ? `${page} 页` : ''
        percentLabel.value = `${(fraction * 100).toFixed(1)}%`
        locationLabel.value = pageLabel.value ? `${pageLabel.value} · ${percentLabel.value}` : percentLabel.value
        if (toc.value.length) activeTocKey.value = pdfActiveTocKey()
        relocateTick.value++
      },
    })
    pdfRenderer = renderer
    host.appendChild(renderer.element)

    const doc = await renderer.ready
    const book = makePdfBook(doc, file) as unknown as FoliateBook
    bookInfo.value.title = formatLanguageMap(book.metadata?.title) || '未命名书籍'
    bookInfo.value.author = formatLanguageMap(book.metadata?.author) || ''
    const tocItems = book.toc as unknown as TocItem[] | Promise<TocItem[]> | undefined
    if (tocItems && typeof (tocItems as Promise<TocItem[]>).then === 'function') {
      const resolved = await (tocItems as Promise<TocItem[]>)
      toc.value = resolved
    } else {
      toc.value = (tocItems ?? []) as TocItem[]
    }

    Promise.resolve(book.getCover?.()).then((blob) => {
      if (blob instanceof Blob) {
        if (bookInfo.value.coverUrl) URL.revokeObjectURL(bookInfo.value.coverUrl)
        bookInfo.value.coverUrl = URL.createObjectURL(blob)
      }
    })

    const start = lastLocation as { fraction?: number; index?: number } | null
    if (start) {
      if (typeof start.index === 'number') await renderer.goTo(start.index)
      else if (typeof start.fraction === 'number') await renderer.goToFraction(start.fraction)
    }
    return true
  } catch (e) {
    error.value = String(e)
    return false
  }
}

export async function pickAndOpen(host: HTMLElement) {
  const base = lastPath.value.replace(/[^\\/]+$/, '')
  const path = await chooseEpubFile(base || undefined)
  if (path) await openBook(path, host)
}

export async function reopenLast(host: HTMLElement) {
  if (lastPath.value) await openBook(lastPath.value, host)
}

type ScrollableRenderer = HTMLElement & {
  scrolled?: boolean
  size?: number
  viewSize?: number
  containerPosition?: number
  getContents?: () => { doc: Document; index: number }[]
}

const wheelDocs = new WeakSet<Document>()
let wheelFlowLock: ReturnType<typeof setTimeout> | null = null

function contentScrollMax(renderer: ScrollableRenderer): number {
  const doc = renderer.getContents?.().find((c) => c.doc)?.doc
  const body = doc?.body
  return Math.max(0, (body?.scrollWidth ?? 0) - (renderer.viewSize ?? 0), (body?.scrollHeight ?? 0) - (renderer.viewSize ?? 0))
}

function handleWheel(e: WheelEvent) {
  if (e.ctrlKey) return
  const renderer = viewRef.value?.renderer as unknown as ScrollableRenderer | undefined
  if (!renderer) return
  const delta = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX
  if (!delta) return
  if (scrollMode.value && renderer.scrolled) {
    e.preventDefault()
    const step = Math.min(360, Math.max(48, Math.abs(delta)))
    const pos = renderer.containerPosition ?? 0
    const max = contentScrollMax(renderer)
    const target = pos + (delta > 0 ? step : -step)
    if (target <= 0 || target >= max) {
      if (wheelFlowLock) return
      wheelFlowLock = setTimeout(() => (wheelFlowLock = null), 220)
      if (delta > 0) turnPage(true)
      else turnPage(false)
      return
    }
    renderer.containerPosition = target
    return
  }
  e.preventDefault()
  if (wheelFlowLock) return
  wheelFlowLock = setTimeout(() => (wheelFlowLock = null), 180)
  if (delta > 0) turnPage(true)
  else turnPage(false)
}

function bindWheelToDoc(doc: Document | undefined) {
  if (!doc || wheelDocs.has(doc)) return
  wheelDocs.add(doc)
  doc.addEventListener('wheel', handleWheel as unknown as EventListener, {
    passive: false,
  })
}

function panBy(delta: number) {
  const renderer = viewRef.value?.renderer as unknown as ScrollableRenderer | undefined
  if (!renderer) return
  if (scrollMode.value && renderer.scrolled) {
    const pos = renderer.containerPosition ?? 0
    const max = contentScrollMax(renderer)
    const target = Math.max(0, Math.min(max, pos + delta))
    renderer.containerPosition = target
    return
  }
  if (Math.abs(delta) < 40) return
  if (wheelFlowLock) return
  wheelFlowLock = setTimeout(() => (wheelFlowLock = null), 220)
  if (delta > 0) void turnPage(true)
  else void turnPage(false)
}

const panDocs = new WeakSet<Document>()
const panState = { active: false, x: 0, y: 0, moved: 0 }

function onPanMove(e: MouseEvent) {
  if (!panState.active) return
  if (!(e.buttons & 1)) {
    onPanEnd()
    return
  }
  if (e.button !== 0 && e.buttons !== 1) {
    onPanEnd()
    return
  }
  const dx = e.clientX - panState.x
  const dy = e.clientY - panState.y
  const delta = Math.abs(dy) > Math.abs(dx) ? dy : dx
  panState.moved += Math.abs(delta)
  panState.x = e.clientX
  panState.y = e.clientY
  panBy(-delta)
}

function onPanEnd() {
  if (!panState.active) return
  panState.active = false
  panState.moved = 0
  document.removeEventListener('mousemove', onPanMove)
  document.removeEventListener('mouseup', onPanEnd)
}

function onPanStart(e: MouseEvent) {
  if (e.button !== 0) return
  const target = e.target as Element | null
  if (target?.closest?.('a, button, input, textarea, select, [contenteditable]')) return
  const doc = target?.ownerDocument ?? document
  const sel = doc.defaultView?.getSelection?.()
  if (sel && !sel.isCollapsed) return
  panState.active = true
  panState.x = e.clientX
  panState.y = e.clientY
  panState.moved = 0
  document.addEventListener('mousemove', onPanMove)
  document.addEventListener('mouseup', onPanEnd)
  doc.addEventListener('mouseup', onPanEnd, { once: true })
}

function bindPanToDoc(doc: Document | undefined) {
  if (!doc || panDocs.has(doc)) return
  panDocs.add(doc)
  doc.addEventListener('mousedown', onPanStart as unknown as EventListener)
}

function installWheelTurn(view: View) {
  const renderer = view.renderer as unknown as ScrollableRenderer | undefined
  if (!renderer) return

  const bindAll = () => {
    renderer.getContents?.().forEach(({ doc }) => {
      bindWheelToDoc(doc)
      bindWheelToDoc(doc.defaultView?.document)
      bindPanToDoc(doc)
    })
  }
  renderer.addEventListener('load', (e: Event) => {
    const doc = (e as CustomEvent<{ doc?: Document }>).detail?.doc
    bindWheelToDoc(doc)
    bindPanToDoc(doc)
    setTimeout(bindAll, 0)
  })
  renderer.addEventListener('wheel', handleWheel as unknown as EventListener, {
    passive: false,
  })
  bindPanToDoc(renderer.ownerDocument)
  bindAll()
}

let followLock: Promise<void> | null = null

export function holdAutoFollow(): () => void {
  autoFollowHold += 1
  let released = false
  return () => {
    if (released) return
    released = true
    autoFollowHold = Math.max(0, autoFollowHold - 1)
  }
}

export async function turnPage(next: boolean, programmatic = false) {
  if (pdfMode.value) {
    if (!pdfRenderer) return
    if (programmatic) programmaticTurns += 1
    else {
      // 手动翻页是用户的明确意图：清掉自动跟随残留的程序标记，
      // 否则若此时恰处在朗读自动跟随的 500ms 窗口内，本次翻页会被
      // emitPageChange 误判为程序翻页，导致「返回朗读位置」提示条不出现。
      programmaticTurns = 0
      lastManualTurnAt = Date.now()
      // 手动翻页可能落回此前自动跟随经过的页号，若 lastRelocatedPage 已等于该页，
      // 轮询会误以为「没有变化」而漏触发。置为 -1 强制下次轮询一定发出一次页变化。
      lastRelocatedPage = -1
      manualTurnSeq += 1
    }
    if (next) await pdfRenderer.next()
    else await pdfRenderer.prev()
    return
  }
  if (!viewRef.value) return
  if (programmatic) programmaticTurns += 1
  else {
    // 同上：手动翻页优先，清除自动跟随残留的程序翻页标记。
    programmaticTurns = 0
    lastManualTurnAt = Date.now()
    lastRelocatedPage = -1
    manualTurnSeq += 1
  }
  try {
    if (next) await viewRef.value.next()
    else await viewRef.value.prev()
  } finally {
    if (programmatic) {
      setTimeout(() => {
        programmaticTurns = Math.max(0, programmaticTurns - 1)
      }, 500)
    }
  }
}

export function currentPageIndex(): number {
  const r = getRendererView() as unknown as {
    page?: number
    pages?: number
  } | null
  return r?.page ?? 0
}

export function totalPages(): number {
  const r = getRendererView() as unknown as { pages?: number } | null
  return r?.pages ?? 0
}

export function atBookEnd(): boolean {
  const r = getRendererView()
  return Boolean(r?.atEnd)
}

/**
 * 在目标章节文档里找出记忆中的那一段：
 * - 段落序号命中且文本对得上，直接返回；
 * - 排版/版本差异可能让序号错位，此时按记忆文本模糊匹配，避免跳到别段；
 * - 都失败时退回按序号取块。
 */
function rememberedBlock(doc: Document, loc: BlockLocation): Element | null {
  const list = nonEmptyBlocks(doc)
  if (!list.length) return doc.body ?? null
  const exact = list[Math.min(loc.index, list.length - 1)] ?? null
  const want = normalizeForMatch(loc.text ?? '').text
  if (!want) return exact
  if (exact && normalizeForMatch(blockText(exact)).text.includes(want)) return exact
  const found = list.find((b) => normalizeForMatch(blockText(b)).text.includes(want))
  return found ?? exact
}

export async function goToBlock(loc: BlockLocation): Promise<Element | null> {
  const view = viewRef.value
  if (!view) return null
  const index = loc.section >= 0 ? loc.section : 0
  const anchor = (doc: Document) => rememberedBlock(doc, loc) ?? doc.body
  const current = sectionIndexOf(rendererDocuments()[0])
  if (index === current) {
    const doc = rendererDocuments().find((d) => sectionIndexOf(d) === index)
    const target = doc ? rememberedBlock(doc, loc) : null
    if (!target) return null
    programmaticTurns += 1
    try {
      await followSentence(target, loc.sentIndex ?? 0)
    } finally {
      setTimeout(() => {
        programmaticTurns = Math.max(0, programmaticTurns - 1)
      }, 500)
    }
    return target
  }
  try {
    await view.renderer?.goTo?.({ index, anchor })
  } catch {
    return null
  }
  return null
}

export async function goToHref(href: string) {
  if (pdfMode.value) {
    if (!pdfRenderer) return
    const m = /^page:(\d+)/.exec(href ?? '')
    if (m) await pdfRenderer.goTo(Number(m[1]) - 1)
    return
  }
  if (!href) return
  const view = viewRef.value
  if (!view) return
  for (let i = 0; i < 6; i += 1) {
    await new Promise((r) => requestAnimationFrame(() => r(null)))
  }
  programmaticTurns += 1
  try {
    await view.goTo(href)
  } catch {
    try {
      await view.goTo(href)
    } catch {
      /* 忽略 */
    }
  } finally {
    setTimeout(() => {
      programmaticTurns = Math.max(0, programmaticTurns - 1)
    }, 400)
  }
  scheduleSyncActiveToc()
}

export function currentSectionIndex(): number {
  if (pdfMode.value) return pdfRenderer?.currentIndex() ?? -1
  const doc = rendererDocuments()[0]
  return doc ? sectionIndexOf(doc) : -1
}

export function sectionCount(): number {
  if (pdfMode.value) return pdfRenderer?.totalPages() ?? 0
  const book = viewRef.value?.book as unknown as { sections?: unknown[] } | undefined
  return book?.sections?.length ?? 0
}

export function hasPrevSection(): boolean {
  return currentSectionIndex() > 0
}

export function hasNextSection(): boolean {
  const idx = currentSectionIndex()
  const count = sectionCount()
  return idx >= 0 && count > 0 && idx < count - 1
}

export async function goToSection(delta: 1 | -1) {
  if (pdfMode.value) {
    if (!pdfRenderer) return
    const target = pdfRenderer.currentIndex() + delta
    if (target < 0 || target >= pdfRenderer.totalPages()) return
    await pdfRenderer.goTo(target)
    return
  }
  const view = viewRef.value
  if (!view) return
  const idx = currentSectionIndex()
  const count = sectionCount()
  if (idx < 0 || count <= 0) return
  const target = idx + delta
  if (target < 0 || target >= count) return
  await view.renderer?.goTo?.({ index: target })
}

export function pagePair(): { page: number; pages: number } {
  if (pdfMode.value) {
    return {
      page: (pdfRenderer?.currentIndex() ?? 0) + 1,
      pages: pdfRenderer?.totalPages() ?? 0,
    }
  }
  const r = getRendererView() as unknown as {
    page?: number
    pages?: number
  } | null
  return { page: (r?.page ?? 0) + 1, pages: r?.pages ?? 0 }
}

export async function goToFraction(fraction: number) {
  if (pdfMode.value) {
    await pdfRenderer?.goToFraction(fraction)
    return
  }
  await viewRef.value?.goToFraction(fraction)
}

const BLOCK_SELECTOR = 'p, li, blockquote, dd, h1, h2, h3, h4, h5, h6, div'
const HL_ATTR = 'data-hreader-hl'
const HL_COLOR = 'rgba(52, 136, 245, 0.8)'

type ViewWithAnnotations = {
  getCFI?: (index: number, range: Range) => string
  addAnnotation?: (annotation: { value: string }) => Promise<unknown>
  deleteAnnotation?: (annotation: { value: string }) => Promise<unknown>
}

type DrawAnnotationDetail = {
  draw?: (fn: unknown, opts?: { color?: string }) => unknown
  annotation?: { value?: string; color?: string }
  doc?: Document
  range?: Range
}

let lastTtsCfi: string | null = null

function onDrawAnnotation(e: Event) {
  const detail = (e as CustomEvent<DrawAnnotationDetail>).detail
  if (!detail?.range || typeof detail.draw !== 'function') return
  const value = detail.annotation?.value ?? ''
  const annotationColor = detail.annotation?.color
  if (!annotationColor && (!lastTtsCfi || value !== lastTtsCfi)) return
  void import('foliate-js/overlayer.js').then(({ Overlayer }) => {
    detail.draw?.(Overlayer.highlight, { color: annotationColor || HL_COLOR })
  })
}
const SENT_SPLIT = /[^。！？…!?；;\n]+[。！？…!?；;\n]+[”’」』）)》】"'\)\]]*|[^。！？…!?；;\n]+/g
const SENT_PUNCT_ONLY = /^[\s。！？…!?；;，、：:—”’「」『』（）()《》【】"'\-]*$/

let sentenceSegmenter: IntlSegmenterInstance | null | undefined

function getSentenceSegmenter(): IntlSegmenterInstance | null {
  if (sentenceSegmenter !== undefined) return sentenceSegmenter
  try {
    const ctor = (Intl as unknown as { Segmenter?: IntlSegmenterConstructor }).Segmenter
    sentenceSegmenter = ctor ? new ctor(undefined, { granularity: 'sentence' }) : null
  } catch {
    sentenceSegmenter = null
  }
  return sentenceSegmenter
}

function mergeSentenceParts(parts: string[]): string[] {
  const out: string[] = []
  for (const part of parts) {
    const t = part.trim()
    if (!t) continue
    if (SENT_PUNCT_ONLY.test(t) && out.length) {
      out[out.length - 1] += part
      continue
    }
    if (SENT_PUNCT_ONLY.test(t) && !out.length) continue
    out.push(part)
  }
  return out
}

function splitSentences(text: string): string[] {
  const segmenter = getSentenceSegmenter()
  if (segmenter) {
    try {
      const parts: string[] = []
      for (const seg of segmenter.segment(text)) parts.push(seg.segment)
      if (parts.length) return mergeSentenceParts(parts)
    } catch {
      /* Segmenter 异常时回退到正则切分 */
    }
  }
  return mergeSentenceParts(text.match(SENT_SPLIT) ?? [])
}

export interface SentenceChunk {
  block: Element
  sentIndex: number
  text: string
  /** 该句为跨页句时，text 是否为「本页可见片段」（裁剪掉了上一页的部分）。 */
  clip?: boolean
}

export interface PageBlock {
  block: Element
  section: number
  index: number
}

export interface BlockLocation {
  section: number
  index: number
  text: string
  sentIndex?: number
}

let chunkCache: { block: Element; count: number; picked: number[] }[] = []

function collectBlocks(): Element[] {
  return collectPageBlocks().map((p) => p.block)
}

function blockText(block: Element): string {
  return (block.textContent ?? '').replace(/\s+/g, ' ').trim()
}

function isContainerBlock(el: Element): boolean {
  return Boolean(el.querySelector(':scope > :is(p, li, blockquote, dd, h1, h2, h3, h4, h5, h6, div)'))
}

function nonEmptyBlocks(doc: Document): Element[] {
  const list = Array.from(doc.body.querySelectorAll(BLOCK_SELECTOR)).filter((b) => !isContainerBlock(b))
  const filtered = list.filter((b) => blockText(b))
  if (filtered.length) return filtered
  return doc.body && blockText(doc.body) ? [doc.body] : []
}

function collectPageBlocks(): PageBlock[] {
  const contents = rendererDocuments()
  const out: PageBlock[] = []
  for (const doc of contents) {
    const section = sectionIndexOf(doc)
    const list = nonEmptyBlocks(doc)
    let index = 0
    for (const block of list) {
      out.push({ block, section, index: index++ })
    }
  }
  return out
}

function sectionIndexOf(doc: Document): number {
  const contents = (
    viewRef.value?.renderer as unknown as {
      getContents?: () => { index: number; doc: Document }[]
    }
  )?.getContents?.()
  const found = contents?.find((c) => c.doc === doc)
  return found?.index ?? -1
}

export function currentBlockInfo(block: Element | null): PageBlock | null {
  return collectPageBlocks().find((p) => p.block === block) ?? null
}

function flattenBlock(block: Element): { text: string; map: { node: Text; offset: number }[] } | null {
  const walker = block.ownerDocument.createTreeWalker(block, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if ((n as Text).nodeValue) nodes.push(n as Text)
  }
  if (!nodes.length) return null
  let text = ''
  const map: { node: Text; offset: number }[] = []
  let pendingSpace = false
  for (const node of nodes) {
    const v = node.nodeValue ?? ''
    for (let i = 0; i < v.length; i += 1) {
      const ch = v[i]
      if (/\s/.test(ch)) {
        pendingSpace = true
        continue
      }
      if (pendingSpace && text.length) {
        map.push({ node, offset: i })
        text += ' '
      }
      pendingSpace = false
      map.push({ node, offset: i })
      text += ch
    }
  }
  if (!text) return null
  return { text, map }
}

function normalizeForMatch(s: string): { text: string; pos: number[] } {
  let text = ''
  const pos: number[] = []
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i]
    if (/\s/.test(ch)) continue
    const c = ch
      .replace(/[\u2018\u2019\u2032]/g, "'")
      .replace(/[\u201c\u201d\u2033]/g, '"')
      .replace(/[\u2013\u2014\u2015]/g, '-')
      .replace(/\u3002/g, '.')
      .replace(/\uff0c/g, ',')
      .replace(/[\u3001\uff1b\uff1a]/g, ',')
      .replace(/[\uff01]/g, '!')
      .replace(/[\uff1f]/g, '?')
    text += c
    pos.push(i)
  }
  return { text, pos }
}

function locateSentence(block: Element, sentence: string): Range | null {
  const doc = block.ownerDocument
  if (!block.getBoundingClientRect().width) return null
  const needle = sentence.replace(/\s+/g, ' ').trim()
  if (!needle) return null
  const flat = flattenBlock(block)
  if (!flat) return null
  const joined = flat.text
  let found = joined.indexOf(needle)
  let endLen = needle.length
  if (found < 0) {
    const flatN = normalizeForMatch(joined)
    const needleN = normalizeForMatch(needle).text
    if (needleN) {
      const nf = flatN.text.indexOf(needleN)
      if (nf >= 0) {
        found = flatN.pos[nf]
        endLen = flatN.pos[nf + needleN.length - 1] - found + 1
      }
    }
  }
  if (found < 0) return null
  const at = (pos: number) => flat.map[Math.min(pos, flat.map.length - 1)]
  const from = at(found)
  const to = at(found + endLen - 1)
  if (!from || !to) return null
  const range = doc.createRange()
  try {
    range.setStart(from.node, from.offset)
    range.setEnd(to.node, to.offset + 1)
    return range.getClientRects().length ? range : null
  } catch {
    return null
  }
}

export function docOrderBlocks(): Element[] {
  return collectBlocks()
}

export function adjacentBlock(from: Element | null, delta: 1 | -1): Element | null {
  const blocks = collectBlocks()
  if (!blocks.length) return null
  const current = from && from.isConnected ? from : null
  const index = current ? blocks.indexOf(current) : -1
  if (index >= 0) {
    const next = index + delta
    if (next >= 0 && next < blocks.length) return blocks[next]
    return null
  }
  if (!current) {
    const r0 = getRendererView() as unknown as {
      size?: number
      scrolled?: boolean
      start?: number
    } | null
    if (r0?.scrolled) {
      const pos = r0.start ?? 0
      if (delta > 0) {
        return blocks.find((b) => b.getBoundingClientRect().top + pos > 1) ?? blocks[0]
      }
      const above = blocks.filter((b) => b.getBoundingClientRect().top + pos <= 1)
      return above[above.length - 1] ?? blocks[0]
    }
    const size = r0?.size ?? 0
    const width = size > 0 ? size : window.innerWidth || document.documentElement.clientWidth
    const visible = blocks.filter((b) => {
      const rr = b.getBoundingClientRect()
      return rr.width > 0 && rr.right > 0 && rr.left < width
    })
    if (visible.length) return delta > 0 ? visible[0] : visible[visible.length - 1]
    const onScreen = blocks
      .filter((b) => {
        const rr = b.getBoundingClientRect()
        return rr.width > 0 && rr.bottom > 0 && rr.right > 0
      })
      .sort((a, b) => {
        const ra = a.getBoundingClientRect()
        const rb = b.getBoundingClientRect()
        return ra.left - rb.left || ra.top - rb.top
      })
    if (onScreen.length) {
      return delta > 0 ? onScreen[0] : onScreen[onScreen.length - 1]
    }
    return delta > 0 ? blocks[0] : blocks[blocks.length - 1]
  }
  const r = current.getBoundingClientRect()
  if (delta > 0) {
    return blocks.find((b) => b.getBoundingClientRect().top > r.bottom + 1) ?? null
  }
  const before = blocks.filter((b) => b.getBoundingClientRect().bottom < r.top - 1)
  return before[before.length - 1] ?? null
}

interface PageFrame {
  scrolled: boolean
  vertical: boolean
  lo: number
  hi: number
  axis: (rr: { left: number; right: number; top: number; bottom: number }) => {
    a: number
    b: number
  }
  inPage: (rr: { left: number; right: number; top: number; bottom: number; width: number }) => boolean
}

function pageFrame(): PageFrame {
  const r = getRendererView()
  const scrolled = r?.scrolled ?? false
  const size = r?.size ?? 0
  const start = r?.start ?? 0
  const end = r?.end ?? start + size
  const pages = r?.pages ?? 0
  const counted = Math.round(size * Math.max(1, pages))
  let vertical = false
  let rtl = false
  try {
    const dir = rendererDirection()
    vertical = dir.vertical
    rtl = dir.rtl
  } catch {
    /* ignore */
  }
  type RR = { left: number; right: number; top: number; bottom: number }
  const map: (rr: RR) => { a: number; b: number } = scrolled ? (vertical ? (rr) => ({ a: counted - rr.right, b: counted - rr.left }) : (rr) => ({ a: rr.top, b: rr.bottom })) : vertical ? (rr) => ({ a: rr.top, b: rr.bottom }) : rtl ? (rr) => ({ a: counted - rr.right, b: counted - rr.left }) : (rr) => ({ a: rr.left, b: rr.right })
  const lo = scrolled ? start : start - size
  const hi = scrolled ? end : start
  const inPage = (rr: RR & { width: number }) => {
    if (rr.width <= 0) return false
    const { a, b } = map(rr)
    return b > lo && a < hi
  }
  return { scrolled, vertical, lo, hi, axis: map, inPage }
}

function viewportFrame(): PageFrame {
  const f: PageFrame = {
    scrolled: true,
    vertical: true,
    lo: 0,
    hi: window.innerHeight || document.documentElement.clientHeight,
    axis: (rr) => ({ a: rr.top, b: rr.bottom }),
    inPage: () => false,
  }
  f.inPage = (rr) => rr.width > 0 && rr.bottom > f.lo && rr.top < f.hi
  return f
}

export function pageSentenceChunks(): SentenceChunk[] {
  const blocks = collectBlocks()
  const r = getRendererView()
  const chunks: SentenceChunk[] = []
  chunkCache = []
  let frame = pageFrame()
  const scrolled = r?.scrolled ?? false
  if (blocks.length) {
    const first = blocks[0].getBoundingClientRect()
    const last = blocks[blocks.length - 1].getBoundingClientRect()
    console.debug('[tts] page', {
      scrolled,
      lo: Math.round(frame.lo),
      hi: Math.round(frame.hi),
      vertical: frame.vertical,
      blocks: blocks.length,
      firstLeft: Math.round(first.left),
      firstTop: Math.round(first.top),
      firstBottom: Math.round(first.bottom),
      lastLeft: Math.round(last.left),
      lastTop: Math.round(last.top),
      lastBottom: Math.round(last.bottom),
    })
    const inF = blocks.filter((b) => {
      const rr = b.getBoundingClientRect()
      return rr.width > 0 && rr.height > 0 && frame.inPage(rr)
    }).length
    if (!inF) frame = viewportFrame()
    console.debug('[tts] frame', {
      inFrame: inF,
      fallback: !inF,
      lo: Math.round(frame.lo),
      hi: Math.round(frame.hi),
    })
  }
  for (const block of blocks) {
    const text = (block.textContent ?? '').replace(/\s+/g, ' ').trim()
    const sentences = splitSentences(text)
    const rect = block.getBoundingClientRect()
    const picked: number[] = []
    sentences.forEach((sentence, i) => {
      const range = locateSentence(block, sentence)
      const rects = range ? Array.from(range.getClientRects()).filter((rr) => rr.width > 0) : []
      let visible: boolean
      if (rects.length) visible = rects.some(frame.inPage)
      else visible = frame.inPage(rect)
      if (visible) {
        chunks.push({ block, sentIndex: i, text: sentence })
        picked.push(i)
      }
    })
    chunkCache.push({ block, count: sentences.length, picked })
  }
  return chunks
}

/**
 * 取「当前页」的第一句，作为朗读的起始位置。
 * - 返回值 SentenceChunk 含所在文本块 block、句序号 sentIndex、句子文本 text；
 * - 找不到任何页内文本块时返回 null；
 * - 供阅读器朗读（useTts 的 startSpeak / speakFromLocation / 翻页续读）调用。
 * - 若第一句是从上一页折页过来的跨页句，只返回「本页可见的那部分文本」
 *   （clip=true），做到所见即所读，不翻页、不读屏幕外的内容。
 */
export function pageStartChunk(): SentenceChunk | null {
  // 收集正文里的全部文本块（按文档顺序排列），是后续筛查的候选池。
  const blocks = collectBlocks()
  if (!blocks.length) return null
  // 页框：由渲染器当前的起始位置、单页尺寸、总页数推导，决定「哪片区域算当前页」。
  let frame = pageFrame()
  // 统计页框内可见的块数量，用于判断页框估算是否可靠。
  const inF = blocks.filter((b) => {
    const rr = b.getBoundingClientRect()
    return rr.width > 0 && rr.height > 0 && frame.inPage(rr)
  }).length
  // 页框内一个块都没有，说明分页器状态异常（如未就绪/尺寸为 0），退化为用可视区域作为页框。
  if (!inF) frame = viewportFrame()
  // useAxis 把块的位置映射到「阅读方向上的先后」，用于挑选最靠前的块。
  const useAxis = frame.axis
  let candidate: { block: Element; score: number } | null = null
  for (const block of blocks) {
    const rr = block.getBoundingClientRect()
    // 跳过没有实际尺寸的块（隐藏或空块）。
    if (rr.width <= 0 || rr.height <= 0) continue
    // 跳过不在当前页框内的块。
    if (!frame.inPage(rr)) continue
    // score 越小表示越靠前，保留最小者，即页首的 block。
    const score = useAxis(rr).a
    if (!candidate || score < candidate.score) candidate = { block, score }
  }
  // 页框内没有任何块，无法定位朗读起点。
  if (!candidate) return null
  // 取该页首块的全部文本并规整空白，再拆分为句子。
  const text = (candidate.block.textContent ?? '').replace(/\s+/g, ' ').trim()
  const sentences = splitSentences(text)
  // 拆不出句子（如纯图片块），返回空文本的起始位置，交由上层处理。
  if (!sentences.length) return { block: candidate.block, sentIndex: 0, text: '' }
  // 逐句定位，找出「第一个真正落在页内」的句子：因为一个块可能横跨两页，
  // 其开头几句可能已被翻到上一页，必须用逐句矩形判断才能找到当前页可见的第一句。
  for (let i = 0; i < sentences.length; i += 1) {
    const range = locateSentence(candidate.block, sentences[i])
    const rects = range ? Array.from(range.getClientRects()).filter((rr) => rr.width > 0) : []
    if (rects.length) {
      const anyIn = rects.some(frame.inPage)
      const startsIn = sentenceStartsIn(frame, rects)
      // 句首不在本页、但有一部分在本页：说明这句是跨页句，
      // 从本页可见的那部分开始读，避免读到屏幕外的前半句。
      if (anyIn && !startsIn && range) {
        const visible = visibleTextOf(range, frame)
        if (visible) {
          return {
            block: candidate.block,
            sentIndex: i,
            text: visible,
            clip: true,
          }
        }
      }
      // 句首落在本页，说明这句从本页开始，直接作为起点。
      if (startsIn) return { block: candidate.block, sentIndex: i, text: sentences[i] }
    } else {
      // 定位失败（如跨节点文本无法精确映射）时，退化取该句作为起点。
      return { block: candidate.block, sentIndex: i, text: sentences[i] }
    }
  }
  // 整块都判定在页外时兜底：仍从该块首句开始，避免朗读无起点。
  return { block: candidate.block, sentIndex: 0, text: sentences[0] }
}

/**
 * 判断某一句的「句首」是否落在当前页内。
 * - 多个矩形说明这句被折行/折页，取阅读方向上最靠前的那个矩形作为句首；
 * - 用该矩形与页框相交来判断「这句从本页开始」，而非「这句有任何一部分在本页」。
 */
function sentenceStartsIn(frame: PageFrame, rects: DOMRect[]): boolean {
  const head = rects.reduce((best, rr) => (frame.axis(rr).a <= frame.axis(best).a ? rr : best))
  return frame.inPage(head)
}

/**
 * 求「跨页句」在当前页可见的那部分文本（A 方案：所见即所读）。
 * - 输入该句的 Range，逐字符测量其矩形，找到第一个落在本页内的字符；
 * - 从该字符开始截取到句尾，即屏幕上看得到的那一段；
 * - 测不出时返回空串，交由上层回退为整句。
 */
function visibleTextOf(range: Range, frame: PageFrame): string {
  const sentence = range.toString()
  if (!sentence) return ''
  // 该句可能横跨多个文本节点，因此逐字符推进时始终用「整句起点」的容器/偏移，
  // 通过 setEnd 收缩到句首起算的第 i 个字符，再取该字符的矩形做页内判定。
  const startNode = range.startContainer
  const startOffset = range.startOffset
  let start = -1
  const probe = range.cloneRange()
  for (let i = 0; i < sentence.length; i += 1) {
    try {
      probe.setStart(startNode, startOffset + i)
      probe.setEnd(startNode, startOffset + i + 1)
    } catch {
      // 偏移越过当前文本节点时（跨节点句子），退回用整句 Range 的行矩形判断。
      break
    }
    const r = probe.getClientRects()[0] ?? probe.getBoundingClientRect()
    if (!r || (r.width <= 0 && r.height <= 0)) continue
    if (frame.inPage(r as DOMRect)) {
      start = i
      break
    }
  }
  if (start < 0) return ''
  const clipped = sentence.slice(start).trim()
  // 裁剪结果过短（只剩标点）时视为无效，交给上层回退。
  if (!clipped || clipped.length < 2) return ''
  return clipped
}

export function collectPageText(): string[] {
  return pageSentenceChunks().map((c) => c.text)
}

export function sentenceCountOf(block: Element): number {
  const text = (block.textContent ?? '').replace(/\s+/g, ' ').trim()
  return splitSentences(text).length
}

export function chunksFrom(block: Element, sentIndex: number, limit = 24): SentenceChunk[] {
  const blocks = collectBlocks()
  const start = blocks.indexOf(block)
  if (start < 0) return []
  const out: SentenceChunk[] = []
  for (let b = start; b < blocks.length && out.length < limit; b += 1) {
    const item = blocks[b]
    const text = (item.textContent ?? '').replace(/\s+/g, ' ').trim()
    const sentences = splitSentences(text)
    const from = b === start ? sentIndex : 0
    for (let i = from; i < sentences.length && out.length < limit; i += 1) {
      out.push({ block: item, sentIndex: i, text: sentences[i] })
    }
  }
  return out
}

export function sentenceOf(block: Element, sentIndex: number): string | null {
  const text = (block.textContent ?? '').replace(/\s+/g, ' ').trim()
  if (!text) return null
  const sentences = splitSentences(text)
  return sentences[sentIndex] ?? null
}

/**
 * 某块（段落）的最后一句索引；块无内容时返回 -1。
 * 用于「上一句」越过段首时定位到上一段的末句。
 */
export function lastSentenceIndexOf(block: Element): number {
  const text = (block.textContent ?? '').replace(/\s+/g, ' ').trim()
  if (!text) return -1
  return splitSentences(text).length - 1
}

export interface ChapterSentenceStats {
  /** 本章总句数（当前渲染章节的全部块）。 */
  total: number
  /** 位于「指定块 + 指定句」之前（不含该句）的句数，用作本章内已读起点。 */
  before: number
}

/**
 * 统计当前章节（即 block 所在的那份渲染文档）的句级位置：
 * 遍历该章所有块并按句切分累加，得到「章内总句数」与「目标句之前的句数」。
 * 用于朗读进度显示成「已读 X / 本章共 N 句」，分母稳定且有意义。
 */
export function chapterSentenceStats(block: Element | null, sentIndex: number): ChapterSentenceStats {
  if (!block || !block.isConnected) return { total: 0, before: 0 }
  const doc = block.ownerDocument
  const blocks = nonEmptyBlocks(doc)
  const target = blocks.indexOf(block)
  let total = 0
  let before = 0
  for (let i = 0; i < blocks.length; i += 1) {
    const text = (blocks[i].textContent ?? '').replace(/\s+/g, ' ').trim()
    const count = splitSentences(text).length
    total += count
    if (i < target) before += count
    else if (i === target) before += Math.max(0, Math.min(sentIndex, count))
  }
  return { total, before }
}

export function clearHighlight() {
  const view = viewRef.value as unknown as ViewWithAnnotations | null
  if (view?.deleteAnnotation && lastTtsCfi) {
    void view.deleteAnnotation({ value: lastTtsCfi }).catch(() => {})
  }
  lastTtsCfi = null
  for (const doc of rendererDocuments()) {
    doc.querySelectorAll(`[${HL_ATTR}]`).forEach((el) => {
      const parent = el.parentNode
      if (!parent) return
      while (el.firstChild) parent.insertBefore(el.firstChild, el)
      parent.removeChild(el)
      parent.normalize()
    })
  }
}

function tryOverlayerHighlight(section: number, range: Range): boolean {
  const view = viewRef.value as unknown as ViewWithAnnotations | null
  if (!view?.addAnnotation || !view.getCFI || section < 0) return false
  let cfi: string
  try {
    cfi = view.getCFI(section, range)
  } catch {
    return false
  }
  if (!cfi) return false
  lastTtsCfi = cfi
  void view.addAnnotation({ value: cfi }).catch(() => {})
  return true
}

export async function revealBlock(loc: BlockLocation): Promise<Element | null> {
  if (!viewRef.value) return null
  const index = loc.section >= 0 ? loc.section : 0
  manualTurnSeq += 1
  programmaticTurns += 1
  setTimeout(() => {
    programmaticTurns = Math.max(0, programmaticTurns - 1)
  }, 500)
  try {
    await viewRef.value.renderer?.goTo?.({
      index,
      anchor: (doc: Document) => rememberedBlock(doc, loc) ?? doc.body,
    })
  } catch (e) {
    return null
  }
  // goTo 是异步翻页，其返回值可能是即将渲染、尚未挂载的元素（isConnected 为 false）。
  // 等页面稳定后，从当前真正渲染的文档中按「章节 + 段落序号/记忆文本」取已连接的块。
  for (let i = 0; i < 6; i += 1) {
    await new Promise((r) => requestAnimationFrame(() => r(null)))
  }
  const doc = rendererDocuments().find((d) => sectionIndexOf(d) === index)
  if (!doc) return null
  const target = rememberedBlock(doc, loc)
  return target && target.isConnected ? target : null
}

function blockAt(doc: Document, index: number): Element {
  const nonEmpty = nonEmptyBlocks(doc)
  return nonEmpty[Math.min(index, nonEmpty.length - 1)] ?? doc.body
}

export function blockByIndex(section: number, index: number): Element | null {
  const contents = rendererDocuments()
  const list = contents.map((doc) => ({ doc, section: sectionIndexOf(doc) }))
  const target = section >= 0 ? list.find((x) => x.section === section) : list[0]
  if (!target) return null
  const el = blockAt(target.doc, index)
  return el && el.isConnected ? el : null
}

export function highlightSentence(block: Element | null, sentIndex: number, clipText?: string) {
  clearHighlight()
  if (!block || !block.isConnected) return
  const raw = clipText && clipText.trim() ? clipText : sentenceOf(block, sentIndex)
  if (!raw) {
    console.warn('[hl] no sentence', { sentIndex })
    return
  }
  const range = locateSentence(block, raw)
  if (!range) {
    console.warn('[hl] locate failed', { sentIndex, text: raw.slice(0, 40) })
    return
  }
  const section = sectionIndexOf(block.ownerDocument)
  const resulting = tryOverlayerHighlight(section, range)
  if (resulting) {
    console.warn('[hl] ok(overlayer)', { sentIndex, cfi: lastTtsCfi })
    return
  }
  const doc = block.ownerDocument
  const spans: HTMLElement[] = []
  try {
    const span = doc.createElement('span')
    span.className = 'hr-hl-now'
    span.setAttribute(HL_ATTR, 'now')
    range.surroundContents(span)
    spans.push(span)
  } catch {
    /* 跨节点/夹元素时 surroundContents 抛异常，改用逐文本节点分段包裹 */
    const pieces = splitRangeByText(range)
    for (const r of pieces) {
      const span = doc.createElement('span')
      span.className = 'hr-hl-now'
      span.setAttribute(HL_ATTR, 'now')
      try {
        r.surroundContents(span)
        spans.push(span)
      } catch {
        /* 单个片段仍失败则跳过 */
      }
    }
  }
  if (!spans.length) {
    console.warn('[hl] surround failed', { sentIndex, text: raw.slice(0, 40) })
    return
  }
  const inBody = spans.every((s) => doc.body.contains(s))
  const bg = doc.defaultView ? doc.defaultView.getComputedStyle(spans[0]).backgroundColor : 'n/a'
  console.warn('[hl] ok', { sentIndex, spans: spans.length, inBody, bg, rects: range.getClientRects().length })
}

function splitRangeByText(range: Range): Range[] {
  const root = range.commonAncestorContainer
  const doc = range.startContainer.ownerDocument ?? (root as Document)
  const walker = doc.createTreeWalker(root.nodeType === Node.TEXT_NODE ? (root.parentNode ?? root) : root, NodeFilter.SHOW_TEXT)
  const out: Range[] = []
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n as Text
    if (!range.intersectsNode(t)) continue
    const start = t === range.startContainer ? range.startOffset : 0
    const end = t === range.endContainer ? range.endOffset : (t.nodeValue ?? '').length
    if (end <= start) continue
    const piece = doc.createRange()
    try {
      piece.setStart(t, start)
      piece.setEnd(t, end)
      out.push(piece)
    } catch {
      /* 越界偏移忽略 */
    }
  }
  return out
}
function sentenceRect(block: Element, sentIndex: number, clipText?: string): DOMRect | null {
  const raw = clipText && clipText.trim() ? clipText : sentenceOf(block, sentIndex)
  if (!raw) return null
  const range = locateSentence(block, raw)
  if (!range) return null
  const size = (getRendererView() as unknown as { viewSize?: number })?.viewSize || getRendererView()?.size || 0
  const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0)
  if (!rects.length) return null
  if (rects.length === 1 || !size) return rects[0]
  const visible = rects.find((r) => r.left >= -1 && r.right <= size + 1)
  return visible ?? rects[0]
}

export function cancelFollow() {
  manualTurnSeq += 1
  followLock = null
}

function anchorForSentence(block: Element, sentIndex: number): Element | Range {
  if (sentIndex > 0) {
    const sentence = sentenceOf(block, sentIndex)
    const range = sentence ? locateSentence(block, sentence) : null
    if (range) {
      const col = columnBounds()
      const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0)
      const split = rects.length > 1 || (col && rects.some((r) => r.right > col.right + 1 || r.bottom > col.bottom + 1))
      if (split) {
        const tail = range.cloneRange()
        tail.collapse(false)
        if (tail.getClientRects().length) return tail
        return range
      }
    }
  }
  return block
}

interface ColumnBounds {
  left: number
  right: number
  top: number
  bottom: number
}

function columnBounds(): ColumnBounds | null {
  const r = getRendererView() as unknown as {
    scrolled?: boolean
    size?: number
    vertical?: boolean
    margin?: number
  } | null
  if (!r?.scrolled || !r.size) return null
  const view = rendererDocuments()[0]?.defaultView
  if (!view) return null
  const size = r.size
  const margin = r.margin ?? 0
  const winW = view.innerWidth
  const winH = view.innerHeight
  const vertical = Boolean(r.vertical) || view.getComputedStyle(view.document.body).writingMode.startsWith('vertical')
  return vertical ? { left: winW - size + margin, right: winW - margin, top: 0, bottom: winH } : { left: 0, right: size - margin, top: 0, bottom: winH }
}

export async function followSentence(block: Element, sentIndex: number, clipText?: string) {
  if (!block.isConnected) return
  if (followLock) await followLock
  const seqAtStart = manualTurnSeq
  const task = (async () => {
    const r = getRendererView() as unknown as {
      scrolled?: boolean
      size?: number
      viewSize?: number
      start?: number
      containerPosition?: number
      scrollToAnchor?: (anchor: Element | Range, select?: boolean) => Promise<void>
      pages?: number
      page?: number
    } | null
    if (!r) return
    if (r.scrolled) {
      const rect = sentenceRect(block, sentIndex, clipText) ?? block.getBoundingClientRect()
      if (!rect.width) return
      const current = r.containerPosition ?? 0
      programmaticTurns += 1
      scrollRendererTo(Math.max(0, current + rect.top - 48))
      setTimeout(() => {
        programmaticTurns = Math.max(0, programmaticTurns - 1)
      }, 500)
      return
    }
    if (typeof r.scrollToAnchor !== 'function') return
    if (manualTurnSeq !== seqAtStart) return
    try {
      programmaticTurns += 1
      await r.scrollToAnchor(anchorForSentence(block, sentIndex), false)
    } catch {
      /* 忽略 */
    } finally {
      setTimeout(() => {
        programmaticTurns = Math.max(0, programmaticTurns - 1)
      }, 500)
    }
  })()
  followLock = task.finally(() => {
    followLock = null
  })
  await followLock
}

export interface BookmarkLoc {
  kind: 'epub' | 'pdf'
  section: number
  sectionLabel: string
  blockIndex: number
  text: string
  fraction: number
  page?: number
}

export interface Bookmark {
  id: string
  bookId: string
  createdAt: number
  label: string
  snippet: string
  loc: BookmarkLoc
}

const BOOKMARK_KEY = 'hreader:bookmarks'
const bookmarkState = ref<Record<string, Bookmark[]>>(readBookmarks())

function readBookmarks(): Record<string, Bookmark[]> {
  try {
    const raw = localStorage.getItem(BOOKMARK_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, Bookmark[]>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function persistBookmarks() {
  try {
    localStorage.setItem(BOOKMARK_KEY, JSON.stringify(bookmarkState.value))
  } catch {
    /* 存储失败时忽略 */
  }
}

export function bookmarksOf(bookId: string): Bookmark[] {
  if (!bookId) return []
  const list = bookmarkState.value[bookId] ?? []
  return [...list].sort((a, b) => a.loc.fraction - b.loc.fraction || a.createdAt - b.createdAt)
}

export function bookmarkedTocKeys(bookId: string): Set<number> {
  const keys = new Set<number>()
  const anchors = tocAnchors()
  if (!anchors.length) return keys
  for (const mark of bookmarksOf(bookId)) {
    if (mark.loc.kind !== 'epub') continue
    let best = -1
    for (const a of anchors) {
      if (a.section <= mark.loc.section) best = a.key
      else break
    }
    if (best >= 0) keys.add(best)
  }
  return keys
}

const activeSectionLabel = () => {
  if (chapterLabel.value) return chapterLabel.value
  const e = tocEntries.value.find((t) => t.key === activeTocKey.value)
  return e?.label ?? ''
}

function captureEpubLocation(): BookmarkLoc | null {
  const contents = (
    viewRef.value?.renderer as unknown as {
      getContents?: () => { index: number; doc: Document }[]
    }
  )?.getContents?.()
  const c = contents?.find((x) => x?.doc?.body)
  if (!c) return null
  const section = typeof c.index === 'number' ? c.index : 0
  const sentIndex = pageStartChunk()
  const block = sentIndex?.block ?? blockByIndex(section, 0)
  const blockIndex = block ? Math.max(0, nonEmptyBlocks(c.doc).indexOf(block)) : 0
  const text = block ? (sentenceOf(block, sentIndex?.sentIndex ?? 0) ?? block.textContent ?? '').trim() : ''
  return {
    kind: 'epub',
    section,
    sectionLabel: activeSectionLabel(),
    blockIndex,
    text: text || (block ? blockText(block) : ''),
    fraction: progress.value,
  }
}

function captureCurrentLoc(): BookmarkLoc | null {
  if (pdfMode.value && pdfRenderer) {
    const page = pdfRenderer.currentIndex() + 1
    return {
      kind: 'pdf',
      section: page - 1,
      sectionLabel: activeSectionLabel(),
      blockIndex: 0,
      text: pageLabel.value,
      fraction: progress.value,
      page,
    }
  }
  if (!viewRef.value) return null
  return captureEpubLocation()
}

export function isAtBookmark(loc: BookmarkLoc): boolean {
  if (loc.kind === 'pdf') {
    return pdfMode.value && !!pdfRenderer && pdfRenderer.currentIndex() === loc.section
  }
  if (pdfMode.value || !viewRef.value) return false
  const current = currentSectionIndex()
  if (current !== loc.section) return false
  const chunk = pageStartChunk()
  if (!chunk) return false
  const blocks = nonEmptyBlocks(chunk.block.ownerDocument)
  const idx = blocks.indexOf(chunk.block)
  return idx >= 0 && Math.abs(idx - loc.blockIndex) <= 0
}

export function toggleBookmarkAtCurrent(bookId: string): boolean {
  if (!bookId) return false
  const loc = captureCurrentLoc()
  if (!loc) return false
  const list = bookmarkState.value[bookId] ?? []
  const existing = list.find((b) => isAtBookmark(b.loc))
  if (existing) {
    bookmarkState.value = {
      ...bookmarkState.value,
      [bookId]: list.filter((b) => b.id !== existing.id),
    }
    persistBookmarks()
    return false
  }
  const snippet = loc.text.replace(/\s+/g, ' ').trim().slice(0, 80)
  const label = loc.sectionLabel || (loc.page ? `第 ${loc.page} 页` : activeSectionLabel())
  const bookmark: Bookmark = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    bookId,
    createdAt: Date.now(),
    label,
    snippet,
    loc,
  }
  bookmarkState.value = { ...bookmarkState.value, [bookId]: [...list, bookmark] }
  persistBookmarks()
  return true
}

export function removeBookmark(bookId: string, id: string) {
  const list = bookmarkState.value[bookId] ?? []
  bookmarkState.value = {
    ...bookmarkState.value,
    [bookId]: list.filter((b) => b.id !== id),
  }
  persistBookmarks()
}

export async function goToHighlight(mark: HighlightMark): Promise<void> {
  const view = viewRef.value
  if (pdfMode.value || !view?.goTo || !mark.cfi) return
  programmaticTurns += 1
  try {
    await view.goTo(mark.cfi)
  } catch {
    /* CFI 无法解析时忽略 */
  } finally {
    setTimeout(() => {
      programmaticTurns = Math.max(0, programmaticTurns - 1)
    }, 400)
  }
  scheduleSyncActiveToc()
}

export async function goToBookmark(bookmark: Bookmark): Promise<void> {
  const loc = bookmark.loc
  if (loc.kind === 'pdf' && pdfMode.value && pdfRenderer) {
    await pdfRenderer.goTo(loc.section)
    return
  }
  await revealBlock({
    section: loc.section,
    index: loc.blockIndex,
    text: loc.text,
  })
}

export const bookmarkHighlight = ref(true)
let highlightLock: Promise<void> | null = null
let highlightTimer: ReturnType<typeof setTimeout> | null = null

const BOOKMARK_HL_COLOR = 'rgba(240, 170, 40, 0.55)'

function epubSections(): { id?: string | number }[] {
  const book = viewRef.value?.book as unknown as {
    sections?: { id?: string | number }[]
  }
  return book?.sections ?? []
}

function bookmarksForActive(bookId: string): Bookmark[] {
  return bookmarksOf(bookId).filter((b) => b.loc.kind === 'epub')
}

async function drawEpubBookmarks(bookId: string): Promise<void> {
  const view = viewRef.value as unknown as {
    resolveCFI?: (cfi: string) => {
      index: number
      anchor: ((doc: Document) => Range | Element) | Range
    }
  }
  if (!view || typeof view.resolveCFI !== 'function') return
  if (highlightTimer) {
    clearTimeout(highlightTimer)
    highlightTimer = null
  }
  const wanted: { value: string; doc?: Document; range?: Range }[] = []
  for (const mark of bookmarksForActive(bookId)) {
    const sec = epubSections()[mark.loc.section]
    const id = sec?.id != null ? String(sec.id) : ''
    if (!id || !mark.loc.text) continue
    try {
      const cfi = `epubcfi(${id}!${mark.loc.blockIndex / 2},${mark.loc.blockIndex / 2}:0,${(mark.loc.blockIndex + 1) / 2}:${mark.loc.text.length})`
      const resolved = view.resolveCFI(cfi)
      const doc = rendererDocuments().find((d) => sectionIndexOf(d) === resolved.index)
      const range = typeof resolved.anchor === 'function' ? resolved.anchor(doc ?? ({} as Document)) : resolved.anchor
      if (range instanceof Range && range.toString().trim()) {
        wanted.push({ value: `hreader-bm:${mark.id}`, doc, range })
      }
    } catch {
      /* CFI 解析失败时跳过该书签 */
    }
  }
  if (highlightLock) await highlightLock.catch(() => {})
  highlightLock = (async () => {
    for (const w of wanted) {
      void import('foliate-js/overlayer.js').then(({ Overlayer }) => {
        const overlayer = (viewRef.value?.renderer as unknown as {
          getContents?: () => { doc: Document; overlayer?: { add?: (v: string, r: Range, f: unknown, o?: unknown) => void } }[]
        })?.getContents?.()?.find((c) => c.doc === w.doc)?.overlayer
        if (!overlayer?.add || !w.range) return
        overlayer.add(w.value, w.range, Overlayer.highlight, { color: BOOKMARK_HL_COLOR })
      })
    }
  })()
  await highlightLock.catch(() => {})
  highlightLock = null
}

export function refreshBookmarkHighlights(bookId: string) {
  if (pdfMode.value || !viewRef.value || !bookmarkHighlight.value) {
    if (highlightTimer) {
      clearTimeout(highlightTimer)
      highlightTimer = null
    }
    return
  }
  if (highlightTimer) clearTimeout(highlightTimer)
  highlightTimer = setTimeout(() => {
    highlightTimer = null
    void drawEpubBookmarks(bookId)
  }, 120)
}

export function enableBookmarkHighlight(on: boolean, bookId?: string) {
  bookmarkHighlight.value = on
  if (bookId) refreshBookmarkHighlights(bookId)
}

export async function copyCfiOfSelection(): Promise<string | null> {
  if (pdfMode.value) return null
  const contents = (
    viewRef.value?.renderer as unknown as {
      getContents?: () => { doc: Document }[]
    }
  )?.getContents?.()
  if (!contents?.length) return null
  for (const { doc } of contents) {
    const cfi = readCfiFromDocument(doc)
    if (cfi) {
      try {
        await navigator.clipboard.writeText(cfi)
      } catch {
        /* 剪贴板不可用时忽略 */
      }
      return cfi
    }
  }
  return null
}
export interface HighlightMark {
  id: string
  bookId: string
  createdAt: number
  cfi: string
  section: number
  text: string
  color: string
}

export const HIGHLIGHT_COLORS = ['#f2b84b', '#8ac4ff', '#7fd1a3', '#e582d8', '#e57272'] as const

const MARKER_KEY = 'hreader:highlights'
const markerState = ref<Record<string, HighlightMark[]>>(readMarkers())
let markerSeq = 0
let markerTimer: ReturnType<typeof setTimeout> | null = null

function readMarkers(): Record<string, HighlightMark[]> {
  try {
    const raw = localStorage.getItem(MARKER_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, HighlightMark[]>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function persistMarkers() {
  try {
    localStorage.setItem(MARKER_KEY, JSON.stringify(markerState.value))
  } catch {
    /* 存储不可用时忽略 */
  }
}

export function highlightsOf(bookId: string): HighlightMark[] {
  return markerState.value[bookId] ?? []
}

export function setHighlightColorOf(id: string, color: string, bookId?: string) {
  const bid = bookId || activeBookId
  if (!bid) return
  const list = highlightsOf(bid)
  const match = list.find((m) => m.id === id)
  if (!match || match.color === color) return
  markerState.value = { ...markerState.value, [bid]: list.map((m) => (m.id === id ? { ...m, color } : m)) }
  persistMarkers()
  const view = viewRef.value as unknown as ViewWithAnnotationApi | null
  if (view?.deleteAnnotation) void view.deleteAnnotation({ value: match.cfi }).catch(() => {})
  const section = match.section
  const contents = (
    viewRef.value?.renderer as unknown as {
      getContents?: () => { index: number; doc: Document }[]
    }
  )?.getContents?.() ?? []
  const target = contents.find((x) => x.index === section)
  if (target) void drawMark(target.doc, { ...match, color })
}

export interface SelectionPopupState {
  visible: boolean
  top: number
  left: number
  text: string
  editing: boolean
  color: string
}

export const selectionPopup = ref<SelectionPopupState>({
  visible: false,
  top: 0,
  left: 0,
  text: '',
  editing: false,
  color: HIGHLIGHT_COLORS[0],
})

interface SelectionContext {
  doc: Document
  range: Range
  section: number
}

let selectionCtx: SelectionContext | null = null
const selectionDocBound = new WeakSet<Document>()
let selectionMainBound = false

type OverlayerHandle = {
  add?: (k: string, r: Range, f: unknown, o?: unknown) => void
  remove?: (k: string) => void
}

function viewContentOf(doc: Document): { index: number; overlayer?: OverlayerHandle } | null {
  const renderer = viewRef.value?.renderer as unknown as {
    getContents?: () => { index: number; doc: Document; overlayer?: OverlayerHandle }[]
  } | null
  const contents = renderer?.getContents?.() ?? []
  const found = contents.find((c) => c.doc === doc)
  if (found) return { index: found.index, overlayer: found.overlayer }
  const idx = sectionIndexOf(doc)
  return idx >= 0 ? { index: idx, overlayer: undefined } : null
}

function hideSelectionPopup() {
  if (selectionPopup.value.visible || selectionPopup.value.editing) {
    selectionPopup.value = { ...selectionPopup.value, visible: false, editing: false }
  selectionCtx = null
  }
}

function rectToWindow(doc: Document, rect: DOMRect): { top: number; left: number } {
  const frame = doc.defaultView?.frameElement as HTMLElement | null
  const offsetX = frame ? frame.getBoundingClientRect().left : 0
  const offsetY = frame ? frame.getBoundingClientRect().top : 0
  return { top: rect.top + offsetY, left: rect.left + offsetX + rect.width / 2 }
}

function onSelectionMouseUp(doc: Document) {
  const sel = doc.defaultView?.getSelection?.()
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
    hideSelectionPopup()
    return
  }
  const text = sel.toString().replace(/\s+/g, ' ').trim()
  if (!text) {
    hideSelectionPopup()
    return
  }
  const range = sel.getRangeAt(0).cloneRange()
  const rect = range.getBoundingClientRect()
  if (!rect || (rect.width === 0 && rect.height === 0)) {
    hideSelectionPopup()
    return
  }
  const content = viewContentOf(doc)
  if (!content) {
    hideSelectionPopup()
    return
  }
  selectionCtx = { doc, range, section: content.index }
  const pos = rectToWindow(doc, rect)
  selectionPopup.value = {
    visible: true,
    top: pos.top,
    left: pos.left,
    text,
    editing: false,
    color: HIGHLIGHT_COLORS[0],
  }
}

function bindSelectionToDoc(doc: Document | undefined) {
  if (!doc || selectionDocBound.has(doc)) return
  selectionDocBound.add(doc)
  doc.addEventListener('mouseup', () => onSelectionMouseUp(doc))
  doc.addEventListener('selectionchange', () => {
    const sel = doc.defaultView?.getSelection?.()
    if (sel && sel.isCollapsed && selectionPopup.value.visible && !selectionPopup.value.editing) {
      hideSelectionPopup()
    }
  })
}

function bindSelectionMainWindow() {
  if (selectionMainBound) return
  selectionMainBound = true
  document.addEventListener('mousedown', (e) => {
    if (!selectionPopup.value.visible) return
    const target = e.target as Element | null
    if (target?.closest?.('[data-selection-popup]')) return
    hideSelectionPopup()
  })
}

function installSelectionListeners() {
  bindSelectionMainWindow()
  const renderer = viewRef.value?.renderer as unknown as {
    getContents?: () => { doc: Document }[]
    addEventListener?: (t: string, f: EventListener) => void
  } | null
  if (!renderer) return
  const bindAll = () => {
    renderer.getContents?.().forEach(({ doc }) => bindSelectionToDoc(doc))
  }
  renderer.addEventListener?.('load', () => setTimeout(bindAll, 0))
  bindAll()
}

export async function copySelection(): Promise<boolean> {
  const text = selectionPopup.value.text || selectionCtx?.range.toString() || ''
  if (!text) return false
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    return false
  }
  selectionCtx?.doc.defaultView?.getSelection?.()?.removeAllRanges()
  hideSelectionPopup()
  return true
}

function cfiForSelection(ctx: SelectionContext): string | null {
  const view = viewRef.value as unknown as {
    getCFI?: (index: number, range: Range) => string
  } | null
  if (!view?.getCFI || ctx.section < 0) return null
  try {
    return view.getCFI(ctx.section, ctx.range) || null
  } catch {
    return null
  }
}

export function beginHighlightSelection() {
  if (!selectionCtx || !selectionPopup.value.text) return
  selectionPopup.value = { ...selectionPopup.value, editing: true, color: HIGHLIGHT_COLORS[0] }
}

export function cancelHighlightSelection() {
  selectionPopup.value = { ...selectionPopup.value, editing: false }
}

export function setHighlightColor(color: string) {
  selectionPopup.value = { ...selectionPopup.value, color }
}

type ViewWithAnnotationApi = {
  addAnnotation?: (annotation: { value: string; color?: string }) => Promise<unknown>
  deleteAnnotation?: (annotation: { value: string }) => Promise<unknown>
}

async function drawMark(doc: Document, mark: HighlightMark): Promise<void> {
  void doc
  const view = viewRef.value as unknown as ViewWithAnnotationApi | null
  if (!view?.addAnnotation) return
  try {
    await view.addAnnotation({ value: mark.cfi, color: mark.color })
  } catch {
    /* 渲染尚未就绪时忽略，翻页后会重试 */
  }
}

export async function confirmHighlightSelection(): Promise<boolean> {
  const ctx = selectionCtx
  if (!ctx || !activeBookId) return false
  const cfi = cfiForSelection(ctx)
  if (!cfi) return false
  const color = selectionPopup.value.color || HIGHLIGHT_COLORS[0]
  const text = ctx.range.toString().replace(/\s+/g, ' ').trim().slice(0, 200)
  const mark: HighlightMark = {
    id: `hl-${Date.now()}-${markerSeq++}`,
    bookId: activeBookId,
    createdAt: Date.now(),
    cfi,
    section: ctx.section,
    text,
    color,
  }
  markerState.value = {
    ...markerState.value,
    [activeBookId]: [...(markerState.value[activeBookId] ?? []), mark],
  }
  persistMarkers()
  await drawMark(ctx.doc, mark)
  ctx.doc.defaultView?.getSelection?.()?.removeAllRanges()
  hideSelectionPopup()
  return true
}

export function refreshHighlightMarks(bookId?: string) {
  const id = bookId || activeBookId
  if (markerTimer) clearTimeout(markerTimer)
  if (pdfMode.value || !viewRef.value || !id) {
    markerTimer = null
    return
  }
  markerTimer = setTimeout(() => {
    markerTimer = null
    const contents = (
      viewRef.value?.renderer as unknown as {
        getContents?: () => { index: number; doc: Document }[]
      }
    )?.getContents?.() ?? []
    const marks = highlightsOf(id)
    for (const mark of marks) {
      const c = contents.find((x) => x.index === mark.section)
      if (c) void drawMark(c.doc, mark)
    }
  }, 160)
}

export function removeHighlight(id: string, bookId?: string) {
  const bid = bookId || activeBookId
  if (!bid) return
  const list = highlightsOf(bid)
  const match = list.find((m) => m.id === id)
  markerState.value = { ...markerState.value, [bid]: list.filter((m) => m.id !== id) }
  persistMarkers()
  const view = viewRef.value as unknown as ViewWithAnnotationApi | null
  if (match && view?.deleteAnnotation) {
    void view.deleteAnnotation({ value: match.cfi }).catch(() => {})
  }
}
