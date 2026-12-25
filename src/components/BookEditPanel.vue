<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { Bold, Code2, Download, FileText, ImagePlus, Italic, Loader2, Save, Trash2, Underline, X } from 'lucide-vue-next'
import { DEFAULT_EXPORT_OPTIONS, EXPORT_FORMATS, chapterSourceText, extractEditableDocument, exportBookText, importImageFile, isTxtSource, listChapterImageKeys, saveBackEpub, type EditableChapter, type EditableDocument, type EditableImage, type ExportFormat, type ExportOptions } from '../core/bookEdit'
import { cacheKeyOf, ensureBookCache } from '../core/bookCache'
import { broadcastBookUpdated, readStoredBookId } from '../core/windows'

const props = defineProps<{
  bookPath: string
  bookTitle?: string
  bookId?: string
  embedded?: boolean
}>()

const cachePath = ref<string | null>(null)

const emit = defineEmits<{
  (e: 'close'): void
}>()

const loading = ref(false)
const errorText = ref('')
const doc = shallowRef<EditableDocument | null>(null)
const chapterIndex = ref(0)
const exportFormat = ref<ExportFormat>('txt')
const exporting = ref(false)
const saving = ref(false)
const dirty = ref(false)
const options = ref<ExportOptions>({ ...DEFAULT_EXPORT_OPTIONS })

const imageUrls = shallowRef<Record<string, string>>({})
const editorRef = ref<HTMLDivElement | null>(null)
const listRef = ref<HTMLElement | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)
const replaceInputRef = ref<HTMLInputElement | null>(null)
const pendingReplaceKey = ref('')
const editVersion = ref(0)
const sourceMode = ref(false)
const sourceText = ref('')
const dragIndex = ref(-1)
const dragOverIndex = ref(-1)
const dragOverAfter = ref(false)
const dragPosX = ref(0)
const dragPosY = ref(0)
const dragOffsetX = ref(0)
const dragOffsetY = ref(0)
const dragGhostText = ref('')
let suppressClick = false

interface HistorySnapshot {
  chapters: EditableChapter[]
  chapterIndex: number
}
const undoStack: HistorySnapshot[] = []
const redoStack: HistorySnapshot[] = []
const canUndo = ref(false)
const canRedo = ref(false)
const HISTORY_LIMIT = 100

const bodyHistory: string[] = []
let bodyCursor = -1
const canBodyUndo = ref(false)
const canBodyRedo = ref(false)
const BODY_REDO_LIMIT = 200
let bodyRedoTimer: ReturnType<typeof setTimeout> | null = null

const currentChapter = computed(() => doc.value?.chapters[chapterIndex.value] ?? null)
const chapterCount = computed(() => doc.value?.chapters.length ?? 0)
const editable = computed(() => !!doc.value && doc.value.chapters.length > 0)
const canSaveBack = computed(() => {
  if (!props.bookPath) return false
  if (cachePath.value) return true
  if (isTxtSource(props.bookPath)) return true
  return /\.epub$/i.test(props.bookPath)
})
const saveHint = computed(() => {
  if (!props.bookPath) return ''
  if (cachePath.value) return '保存只写入书籍缓存副本，原文件保持不变，阅读端会自动刷新'
  if (!canSaveBack.value) return '该格式不支持原地保存，请使用「导出」另存为 EPUB / TXT'
  return '保存将写入书籍副本文件，原文件保持不变'
})
const totalChars = computed(() => {
  editVersion.value
  return doc.value ? doc.value.chapters.reduce((sum, c) => sum + chapterSourceText(c).replace(/\[\[IMG:[^\]]+\]\]/g, '').length, 0) : 0
})
const totalImages = computed(() => {
  editVersion.value
  return doc.value ? doc.value.chapters.reduce((sum, c) => sum + listChapterImageKeys(c).length, 0) : 0
})

const chapterImages = computed(() => {
  editVersion.value
  return currentChapter.value ? listChapterImageKeys(currentChapter.value) : []
})

function buildImageUrls(value: EditableDocument | null) {
  Object.values(imageUrls.value).forEach((url) => URL.revokeObjectURL(url))
  const next: Record<string, string> = {}
  if (value) {
    for (const [key, image] of Object.entries(value.images)) {
      next[key] = URL.createObjectURL(new Blob([image.data], { type: image.mime }))
    }
  }
  imageUrls.value = next
}

function addImageUrl(image: EditableImage) {
  if (imageUrls.value[image.key]) return
  imageUrls.value = { ...imageUrls.value, [image.key]: URL.createObjectURL(new Blob([image.data], { type: image.mime })) }
}

async function load() {
  if (!props.bookPath) return
  loading.value = true
  errorText.value = ''
  doc.value = null
  chapterIndex.value = 0
  try {
    const cacheKey = props.bookId || readStoredBookId(props.bookPath)
    cachePath.value = cacheKey ? await ensureBookCache(props.bookPath, cacheKeyOf(props.bookPath, cacheKey)) : null
    const readPath = cachePath.value ?? props.bookPath
    doc.value = await extractEditableDocument(readPath)
    if (props.bookTitle) doc.value.title = props.bookTitle
    buildImageUrls(doc.value)
    if (doc.value.readOnlyReason) errorText.value = doc.value.readOnlyReason
  } catch (e) {
    errorText.value = `读取失败：${(e as Error)?.message ?? e}`
  } finally {
    loading.value = false
  }
  await nextTick()
  syncEditorContent()
}

function syncEditorContent() {
  const el = editorRef.value
  if (!el || !currentChapter.value) return
  el.innerHTML = hydrateImages(currentChapter.value.html || '')
  resetBodyHistory()
}

function hydrateImages(html: string): string {
  const root = document.createElement('div')
  root.innerHTML = html
  for (const img of Array.from(root.querySelectorAll('img')) as HTMLImageElement[]) {
    const key = img.getAttribute('data-img-key') || ''
    const url = imageUrls.value[key]
    if (url) {
      img.setAttribute('src', url)
      img.setAttribute('data-asset-url', url)
    }
  }
  return root.innerHTML
}

function dehydrateImages(): string {
  const el = editorRef.value
  if (!el) return ''
  const clone = el.cloneNode(true) as HTMLElement
  for (const img of Array.from(clone.querySelectorAll('img')) as HTMLImageElement[]) {
    img.removeAttribute('src')
    img.removeAttribute('data-asset-url')
  }
  return clone.innerHTML
}

function onEditorInput() {
  if (!currentChapter.value || !editorRef.value) return
  const html = dehydrateImages()
  currentChapter.value.html = html
  editVersion.value += 1
  dirty.value = true
  scheduleBodyCommit(html)
}

function scheduleBodyCommit(html: string) {
  if (bodyRedoTimer) clearTimeout(bodyRedoTimer)
  const captured = html
  bodyRedoTimer = setTimeout(() => {
    bodyRedoTimer = null
    commitBodyHistory(captured)
  }, 600)
}

function flushBodyCommit() {
  if (bodyRedoTimer) {
    clearTimeout(bodyRedoTimer)
    bodyRedoTimer = null
    if (!sourceMode.value && currentChapter.value) {
      const el = editorRef.value
      const html = el ? dehydrateImages() : currentChapter.value.html
      if (html) commitBodyHistory(html)
    }
  }
}

function resetBodyHistory() {
  if (bodyRedoTimer) {
    clearTimeout(bodyRedoTimer)
    bodyRedoTimer = null
  }
  bodyHistory.length = 0
  bodyHistory.push(currentChapter.value?.html ?? '')
  bodyCursor = 0
  syncBodyFlags()
}

function commitBodyHistory(html: string) {
  const current = bodyHistory[bodyCursor]
  if (html === current) return
  if (bodyCursor < bodyHistory.length - 1) bodyHistory.splice(bodyCursor + 1)
  bodyHistory.push(html)
  if (bodyHistory.length > BODY_REDO_LIMIT) bodyHistory.shift()
  bodyCursor = bodyHistory.length - 1
  syncBodyFlags()
}

function syncBodyFlags() {
  canBodyUndo.value = bodyCursor > 0
  canBodyRedo.value = bodyCursor >= 0 && bodyCursor < bodyHistory.length - 1
}

function applyBodyHtml(html: string) {
  if (!currentChapter.value) return
  currentChapter.value.html = html
  editVersion.value += 1
  dirty.value = true
  if (sourceMode.value) sourceText.value = formatSource(html)
  else nextTick(() => {
    const el = editorRef.value
    if (el) el.innerHTML = hydrateImages(html)
  })
}

function bodyUndo() {
  flushBodyCommit()
  if (bodyCursor <= 0) return
  bodyCursor -= 1
  const html = bodyHistory[bodyCursor]
  if (html === undefined) return
  applyBodyHtml(html)
  syncBodyFlags()
}

function bodyRedo() {
  flushBodyCommit()
  if (bodyCursor >= bodyHistory.length - 1) return
  bodyCursor += 1
  const html = bodyHistory[bodyCursor]
  if (html === undefined) return
  applyBodyHtml(html)
  syncBodyFlags()
}

function toggleSourceMode() {
  if (!currentChapter.value) return
  if (!sourceMode.value) {
    flushBodyCommit()
    currentChapter.value.html = dehydrateImages()
    sourceText.value = formatSource(currentChapter.value.html)
    sourceMode.value = true
  } else {
    applySourceText()
    sourceMode.value = false
    nextTick(syncEditorContent)
  }
}

function formatSource(html: string): string {
  const root = document.createElement('div')
  root.innerHTML = html || ''
  return root.innerHTML.replace(/></g, '>\n<')
}

function applySourceText() {
  const chapter = currentChapter.value
  if (!chapter) return
  const root = document.createElement('div')
  root.innerHTML = sourceText.value
  for (const img of Array.from(root.querySelectorAll('img')) as HTMLImageElement[]) {
    img.removeAttribute('src')
    img.removeAttribute('data-asset-url')
  }
  chapter.html = root.innerHTML
  editVersion.value += 1
  dirty.value = true
  sourceText.value = formatSource(chapter.html)
}

function exec(cmd: string, value?: string) {
  if (sourceMode.value) return
  editorRef.value?.focus()
  document.execCommand(cmd, false, value)
  onEditorInput()
}

function setBlock(tag: 'h1' | 'h2' | 'h3' | 'p') {
  exec('formatBlock', tag)
}

let titleHistoryPending = false
let titleHistoryTimer: ReturnType<typeof setTimeout> | null = null

function onChapterTitleInput(e: Event) {
  const chapter = currentChapter.value
  if (!chapter) return
  if (!titleHistoryPending) {
    pushHistory()
    titleHistoryPending = true
  }
  if (titleHistoryTimer) clearTimeout(titleHistoryTimer)
  titleHistoryTimer = setTimeout(() => {
    titleHistoryPending = false
    titleHistoryTimer = null
  }, 800)
  chapter.title = (e.target as HTMLInputElement).value
  dirty.value = true
}

function setAlign(align: 'left' | 'center' | 'right') {
  exec('justifyLeft')
  if (align === 'center') exec('justifyCenter')
  else if (align === 'right') exec('justifyRight')
}

function onBlockSelect(e: Event) {
  const el = e.target as HTMLSelectElement
  const tag = el.value as 'h1' | 'h2' | 'h3' | 'p'
  if (tag) setBlock(tag)
  el.selectedIndex = 0
}

function onAlignSelect(e: Event) {
  const el = e.target as HTMLSelectElement
  const align = el.value as 'left' | 'center' | 'right'
  if (align) setAlign(align)
  el.selectedIndex = 0
}

function setFontSize(size: string) {
  exec('styleWithCSS', 'true')
  exec('fontSize', size)
}

function setColor(color: string) {
  exec('styleWithCSS', 'true')
  exec('foreColor', color)
}

function insertImageNode(key: string) {
  const el = editorRef.value
  if (!el) return
  el.focus()
  const img = document.createElement('img')
  img.setAttribute('data-img-key', key)
  img.setAttribute('alt', '')
  const url = imageUrls.value[key]
  if (url) {
    img.setAttribute('src', url)
    img.setAttribute('data-asset-url', url)
  }
  const selection = window.getSelection()
  if (selection && selection.rangeCount > 0 && el.contains(selection.anchorNode)) {
    const range = selection.getRangeAt(0)
    range.deleteContents()
    range.insertNode(img)
    const spacer = document.createTextNode('\u200b')
    img.after(spacer)
    range.setStart(spacer, 1)
    range.collapse(true)
    selection.removeAllRanges()
    selection.addRange(range)
  } else {
    el.appendChild(img)
    el.appendChild(document.createTextNode('\u200b'))
  }
  onEditorInput()
  const chapter = currentChapter.value
  if (chapter) {
    const keys = listChapterImageKeys(chapter)
    if (!keys.includes(key)) chapter.images = [...chapter.images, key]
  }
  requestAnimationFrame(() => img.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
}

async function onPickImage(e: Event) {
  const input = e.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (!doc.value || !files.length) return
  for (const file of files) {
    try {
      const image = await importImageFile(file)
      if (!doc.value) return
      doc.value.images[image.key] = image
      addImageUrl(image)
      await nextTick()
      insertImageNode(image.key)
    } catch (err) {
      errorText.value = `图片导入失败：${(err as Error)?.message ?? err}`
    }
  }
}

function deleteImageAt(key: string) {
  const el = editorRef.value
  if (!el) return
  const nodes = Array.from(el.querySelectorAll('img')) as HTMLImageElement[]
  for (const img of nodes) {
    if (img.getAttribute('data-img-key') === key) img.remove()
  }
  onEditorInput()
}

function locateImage(key: string) {
  const el = editorRef.value
  if (!el) return
  const target = Array.from(el.querySelectorAll('img')).find((img) => img.getAttribute('data-img-key') === key) as HTMLImageElement | undefined
  if (!target) return
  target.scrollIntoView({ block: 'center', behavior: 'smooth' })
  target.classList.add('img-flash')
  window.setTimeout(() => target.classList.remove('img-flash'), 1200)
}

function replaceWithLocal(oldKey: string) {
  pendingReplaceKey.value = oldKey
  replaceInputRef.value?.click()
}

async function onReplaceImage(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  const oldKey = pendingReplaceKey.value
  pendingReplaceKey.value = ''
  if (!doc.value || !file || !oldKey) return
  try {
    const image = await importImageFile(file)
    doc.value.images[image.key] = image
    addImageUrl(image)
    await nextTick()
    const el = editorRef.value
    if (el) {
      const url = imageUrls.value[image.key]
      for (const img of Array.from(el.querySelectorAll('img')) as HTMLImageElement[]) {
        if (img.getAttribute('data-img-key') === oldKey) {
          img.setAttribute('data-img-key', image.key)
          if (url) {
            img.setAttribute('src', url)
            img.setAttribute('data-asset-url', url)
          }
        }
      }
      onEditorInput()
    }
    if (currentChapter.value) {
      currentChapter.value.images = currentChapter.value.images.map((k) => (k === oldKey ? image.key : k))
    }
  } catch (err) {
    errorText.value = `图片替换失败：${(err as Error)?.message ?? err}`
  }
}

function removeSelectedImage() {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return
  const node = selection.anchorNode
  const el = node?.nodeType === Node.ELEMENT_NODE ? (node as Element) : node?.parentElement
  const img = el?.closest('img')
  if (img && editorRef.value?.contains(img)) {
    img.remove()
    onEditorInput()
  }
}

function selectChapter(index: number) {
  if (suppressClick) {
    suppressClick = false
    return
  }
  if (sourceMode.value) applySourceText()
  chapterIndex.value = index
  if (sourceMode.value) {
    sourceText.value = formatSource(currentChapter.value?.html || '')
  } else {
    nextTick(syncEditorContent)
  }
}

function commitEditorIfActive() {
  if (!sourceMode.value && currentChapter.value) {
    currentChapter.value.html = dehydrateImages()
  } else if (sourceMode.value) {
    applySourceText()
  }
}

function deleteChapter(index: number) {
  const chapters = doc.value?.chapters
  if (!chapters || chapters.length <= 1) return
  const target = chapters[index]
  if (!target) return
  const name = target.title || `${index + 1}`
  if (!window.confirm(`确定删除章节「${name}」吗？`)) return
  pushHistory()
  chapters.splice(index, 1)
  normalizeLevels(chapters)
  if (chapterIndex.value > index) chapterIndex.value -= 1
  if (chapterIndex.value >= chapters.length) chapterIndex.value = chapters.length - 1
  editVersion.value += 1
  dirty.value = true
  if (sourceMode.value) sourceText.value = formatSource(currentChapter.value?.html || '')
  else nextTick(syncEditorContent)
}

function addChapter(afterIndex: number, asChild: boolean) {
  const chapters = doc.value?.chapters
  if (!chapters) return
  commitEditorIfActive()
  const baseLevel = chapters[afterIndex]?.level || 1
  const level = asChild ? Math.min(baseLevel + 1, 6) : baseLevel
  pushHistory()
  chapters.splice(afterIndex + 1, 0, {
    title: '新章节',
    text: '',
    html: '<p></p>',
    isVolume: false,
    level,
    images: [],
  })
  chapterIndex.value = afterIndex + 1
  editVersion.value += 1
  dirty.value = true
  if (sourceMode.value) sourceText.value = formatSource(currentChapter.value?.html || '')
  else nextTick(syncEditorContent)
}

function indentChapter(index: number, delta: number) {
  const chapters = doc.value?.chapters
  const chapter = chapters?.[index]
  if (!chapters || !chapter) return
  const next = Math.max(1, Math.min(chapter.level + delta, 6))
  if (next === chapter.level) return
  pushHistory()
  chapter.level = next
  normalizeLevels(chapters)
  editVersion.value += 1
  dirty.value = true
}

function normalizeLevels(chapters: EditableDocument['chapters']): void {
  let prev = 0
  for (const chapter of chapters) {
    if (chapter.level < 1) chapter.level = 1
    if (chapter.level > prev + 1) chapter.level = prev + 1
    prev = chapter.level
  }
}

function snapshotChapters(chapters: EditableChapter[]): EditableChapter[] {
  return chapters.map((c) => ({
    title: c.title,
    text: c.text,
    html: c.html,
    level: c.level,
    isVolume: c.isVolume,
    images: [...c.images],
    section: c.section,
    href: c.href,
    sourceHref: c.sourceHref,
    anchor: c.anchor,
  }))
}

function syncHistoryFlags() {
  canUndo.value = undoStack.length > 0
  canRedo.value = redoStack.length > 0
}

function pushHistory() {
  const chapters = doc.value?.chapters
  if (!chapters) return
  commitEditorIfActive()
  undoStack.push({ chapters: snapshotChapters(chapters), chapterIndex: chapterIndex.value })
  if (undoStack.length > HISTORY_LIMIT) undoStack.shift()
  redoStack.length = 0
  syncHistoryFlags()
}

function restoreSnapshot(snapshot: HistorySnapshot) {
  const current = doc.value
  if (!current) return
  const chapters = snapshotChapters(snapshot.chapters)
  doc.value = { ...current, chapters }
  chapterIndex.value = Math.max(0, Math.min(snapshot.chapterIndex, chapters.length - 1))
  editVersion.value += 1
  dirty.value = true
  if (sourceMode.value) sourceText.value = formatSource(currentChapter.value?.html || '')
  else nextTick(syncEditorContent)
}

function undo() {
  if (!undoStack.length) return
  const current = doc.value
  if (!current) return
  commitEditorIfActive()
  redoStack.push({ chapters: snapshotChapters(current.chapters), chapterIndex: chapterIndex.value })
  const snapshot = undoStack.pop()!
  restoreSnapshot(snapshot)
  syncHistoryFlags()
}

function redo() {
  if (!redoStack.length) return
  const current = doc.value
  if (!current) return
  commitEditorIfActive()
  undoStack.push({ chapters: snapshotChapters(current.chapters), chapterIndex: chapterIndex.value })
  const snapshot = redoStack.pop()!
  restoreSnapshot(snapshot)
  syncHistoryFlags()
}

function onRowPointerDown(index: number, e: PointerEvent) {
  if (e.button !== 0) return
  const row = (e.currentTarget as HTMLElement | null)
  if (!row) return
  const startY = e.clientY
  const startX = e.clientX
  let active = false
  const target = e.target as Element | null
  const fromHandle = !!target?.closest('.chapter-drag')

  const cleanup = () => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onCancel)
  }

  const onMove = (ev: PointerEvent) => {
    if (!active) {
      if (Math.abs(ev.clientY - startY) < 4 && Math.abs(ev.clientX - startX) < 4) return
      if (!fromHandle && Math.abs(ev.clientY - startY) < 8) return
      active = true
      dragIndex.value = index
      dragGhostText.value = row.querySelector('.chapter-name')?.textContent || `第 ${index + 1} 章`
      const rect = row.getBoundingClientRect()
      dragOffsetY.value = startY - rect.top
      dragOffsetX.value = startX - rect.left
    }
    dragPosX.value = ev.clientX
    dragPosY.value = ev.clientY
    computeDropTarget(ev.clientX, ev.clientY)
  }

  const onUp = () => {
    cleanup()
    if (active) {
      suppressClick = true
      applyReorder(index, dragOverIndex.value, dragOverAfter.value)
    }
    dragIndex.value = -1
    dragOverIndex.value = -1
    dragOverAfter.value = false
    dragGhostText.value = ''
    active = false
  }

  const onCancel = () => {
    cleanup()
    dragIndex.value = -1
    dragOverIndex.value = -1
    dragOverAfter.value = false
    dragGhostText.value = ''
    active = false
  }

  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onCancel)
}

function computeDropTarget(_clientX: number, clientY: number) {
  const list = listRef.value
  if (!list) {
    dragOverIndex.value = -1
    dragOverAfter.value = false
    return
  }
  const listRect = list.getBoundingClientRect()
  const rows = Array.from(list.querySelectorAll('.chapter-row')) as HTMLElement[]
  if (!rows.length) {
    dragOverIndex.value = -1
    dragOverAfter.value = false
    return
  }
  if (clientY < listRect.top) {
    dragOverIndex.value = 0
    dragOverAfter.value = false
    return
  }
  for (let i = 0; i < rows.length; i++) {
    const rect = rows[i]!.getBoundingClientRect()
    if (clientY < rect.top + rect.height / 2) {
      dragOverIndex.value = i
      dragOverAfter.value = false
      return
    }
    if (clientY >= rect.top + rect.height / 2 && clientY <= rect.bottom) {
      dragOverIndex.value = i
      dragOverAfter.value = true
      return
    }
  }
  dragOverIndex.value = rows.length - 1
  dragOverAfter.value = true
}

function applyReorder(from: number, index: number, after: boolean) {
  const chapters = doc.value?.chapters
  if (!chapters || from < 0 || !chapters[from] || index < 0) return
  let insertAt = after ? index + 1 : index
  if (from < insertAt) insertAt -= 1
  if (insertAt === from) return
  commitEditorIfActive()
  pushHistory()
  const [moved] = chapters.splice(from, 1)
  if (!moved) return
  chapters.splice(insertAt, 0, moved)
  normalizeLevels(chapters)
  if (chapterIndex.value === from) chapterIndex.value = insertAt
  else if (from < chapterIndex.value && insertAt >= chapterIndex.value) chapterIndex.value -= 1
  else if (from > chapterIndex.value && insertAt <= chapterIndex.value) chapterIndex.value += 1
  editVersion.value += 1
  dirty.value = true
  if (sourceMode.value) sourceText.value = formatSource(currentChapter.value?.html || '')
  else nextTick(syncEditorContent)
}

watch(doc, () => {
  nextTick(syncEditorContent)
})

async function doExport() {
  if (!doc.value || exporting.value) return
  exporting.value = true
  errorText.value = ''
  try {
    const derived = cachePath.value ?? (isTxtSource(props.bookPath) && exportFormat.value === 'epub' ? props.bookPath : undefined)
    await exportBookText(doc.value, options.value, exportFormat.value, derived)
    emit('close')
  } catch (e) {
    errorText.value = `导出失败：${(e as Error)?.message ?? e}`
  } finally {
    exporting.value = false
  }
}

async function doSave() {
  if (!doc.value || saving.value || !canSaveBack.value) return
  const message = cachePath.value
    ? '确定保存吗？将写入书籍的缓存副本（阅读端会同步刷新），原文件保持不变。'
    : '确定保存吗？此操作会写入书籍副本文件，原文件保持不变。'
  if (!window.confirm(message)) return
  saving.value = true
  errorText.value = ''
  try {
    await saveBackEpub(doc.value, options.value, cachePath.value ?? props.bookPath)
    dirty.value = false
    const key = props.bookId || readStoredBookId(props.bookPath)
    if (key) await broadcastBookUpdated(key, props.bookPath)
  } catch (e) {
    errorText.value = `保存失败：${(e as Error)?.message ?? e}`
  } finally {
    saving.value = false
  }
}

function requestClose() {
  if (dirty.value && !window.confirm('有未保存的修改，确定要关闭吗？关闭后修改将丢失。')) return
  emit('close')
}

function onKeydown(e: KeyboardEvent) {
  const ctrl = e.ctrlKey || e.metaKey
  if (ctrl && e.key.toLowerCase() === 's') {
    e.preventDefault()
    void doSave()
    return
  }
  if (ctrl && !e.altKey) {
    const key = e.key.toLowerCase()
    const target = e.target as Element | null
    const inRichEditor = !sourceMode.value && !!editorRef.value && !!target && editorRef.value.contains(target)
    const isUndo = key === 'z' && !e.shiftKey
    const isRedo = key === 'y' || (key === 'z' && e.shiftKey)

    if (inRichEditor) {
      if (isUndo) {
        if (canBodyUndo.value) {
          e.preventDefault()
          bodyUndo()
        }
        return
      }
      if (isRedo) {
        if (canBodyRedo.value) {
          e.preventDefault()
          bodyRedo()
        }
        return
      }
    }

    if (isUndo) {
      if (undoStack.length) {
        e.preventDefault()
        undo()
      }
      return
    }
    if (isRedo) {
      if (redoStack.length) {
        e.preventDefault()
        redo()
      }
      return
    }
  }
  if (e.key === 'Escape') requestClose()
}

onMounted(() => {
  void load()
  syncHistoryFlags()
  window.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  if (titleHistoryTimer) clearTimeout(titleHistoryTimer)
  if (bodyRedoTimer) clearTimeout(bodyRedoTimer)
  Object.values(imageUrls.value).forEach((url) => URL.revokeObjectURL(url))
})
</script>

<template>
  <div class="edit-overlay" :class="{ embedded }" @pointerdown.self="embedded ? undefined : requestClose()">
    <section class="edit-panel" :class="{ embedded }" @pointerdown.stop>
      <header class="edit-head">
        <div class="edit-head-title" :title="bookTitle || bookPath">
          <FileText :size="18" />
          <span>{{ doc?.title || bookTitle || '编辑与导出' }}</span>
          <span v-if="dirty" class="dirty-dot" title="有未保存的修改">●</span>
        </div>
        <button class="edit-close" title="关闭" aria-label="关闭" @click="requestClose()">
          <X :size="18" />
        </button>
      </header>

      <div v-if="loading" class="edit-state">
        <Loader2 :size="22" class="spin" />
        <span>正在解析书籍内容…</span>
      </div>

      <div v-else-if="!editable" class="edit-state error">
        <span>{{ errorText || '该书没有可编辑的正文内容' }}</span>
      </div>

      <template v-else>
        <div class="edit-body">
          <aside ref="listRef" class="chapter-list">
            <div class="meta-stats">{{ chapterCount }} 章 · {{ totalChars }} 字 · {{ totalImages }} 图</div>
            <div class="chapter-hint">
              <span>拖动 ⠿ 或章名排序；⇥/⇤ 调整层级</span>
              <span class="history-ops">
                <button class="op-btn" title="撤销 (Ctrl+Z)" aria-label="撤销" :disabled="!canUndo" @click="undo()">↶</button>
                <button class="op-btn" title="重做 (Ctrl+Y)" aria-label="重做" :disabled="!canRedo" @click="redo()">↷</button>
              </span>
            </div>
            <div
              v-for="(chapter, index) in doc?.chapters"
              :key="index"
              class="chapter-row"
              :class="{ dragging: dragIndex === index, 'drop-before': dragOverIndex === index && dragIndex !== index && !dragOverAfter, 'drop-after': dragOverIndex === index && dragIndex !== index && dragOverAfter }"
              @pointerdown="onRowPointerDown(index, $event)"
            >
              <div class="chapter-item" :class="{ active: index === chapterIndex }" :style="{ paddingLeft: `${6 + (chapter.level - 1) * 14}px` }" @click="selectChapter(index)">
                <span class="chapter-drag" title="拖动排序">⠿</span>
                <span class="chapter-no">{{ index + 1 }}</span>
                <span class="chapter-name">{{ chapter.title || '(无标题)' }}</span>
              </div>
              <div class="chapter-ops">
                <button class="op-btn" title="提升层级" :disabled="chapter.level <= 1" @click="indentChapter(index, -1)">⇤</button>
                <button class="op-btn" title="降低层级" :disabled="chapter.level >= 6" @click="indentChapter(index, 1)">⇥</button>
                <button class="op-btn" title="在下方新增同级章节" @click="addChapter(index, false)">＋</button>
                <button class="op-btn danger" title="删除本章" :disabled="(doc?.chapters.length ?? 0) <= 1" @click="deleteChapter(index)">✕</button>
              </div>
            </div>
          </aside>
          <div v-if="dragIndex >= 0" class="drag-ghost" :style="{ left: `${dragPosX - dragOffsetX}px`, top: `${dragPosY - dragOffsetY}px` }">
            <span class="chapter-drag">⠿</span>
            <span class="drag-ghost-name">{{ dragGhostText }}</span>
          </div>
          <div class="editor">
            <input class="chapter-title-input" :value="currentChapter?.title" placeholder="章节标题" @input="onChapterTitleInput($event)" />

            <div class="rte-toolbar">
              <div class="rte-group rte-undo">
                <button class="rte-btn rte-arrow" title="撤销正文 (Ctrl+Z)" :disabled="!canBodyUndo || sourceMode" @mousedown.prevent @click="bodyUndo()">↶</button>
                <button class="rte-btn rte-arrow" title="重做正文 (Ctrl+Y)" :disabled="!canBodyRedo || sourceMode" @mousedown.prevent @click="bodyRedo()">↷</button>
              </div>
              <div class="rte-group">
                <button class="rte-btn" title="加粗" @mousedown.prevent @click="exec('bold')"><Bold :size="15" /></button>
                <button class="rte-btn" title="斜体" @mousedown.prevent @click="exec('italic')"><Italic :size="15" /></button>
                <button class="rte-btn" title="下划线" @mousedown.prevent @click="exec('underline')"><Underline :size="15" /></button>
                <button class="rte-btn" title="删除线" @mousedown.prevent @click="exec('strikeThrough')"><span class="rte-strike">S</span></button>
              </div>
              <div class="rte-group">
                <select class="rte-select" title="段落样式" @change="onBlockSelect($event)">
                  <option value="" selected disabled>样式</option>
                  <option value="h1">标题 H1</option>
                  <option value="h2">标题 H2</option>
                  <option value="h3">标题 H3</option>
                  <option value="p">正文段落</option>
                </select>
                <select class="rte-select" title="对齐方式" @change="onAlignSelect($event)">
                  <option value="" selected disabled>对齐</option>
                  <option value="left">左对齐</option>
                  <option value="center">居中</option>
                  <option value="right">右对齐</option>
                </select>
              </div>
              <div class="rte-group">
                <select class="rte-select" title="字号" @change="setFontSize(($event.target as HTMLSelectElement).value)">
                  <option value="">字号</option>
                  <option value="1">特小</option>
                  <option value="2">小</option>
                  <option value="3">正常</option>
                  <option value="4">大</option>
                  <option value="5">特大</option>
                  <option value="6">巨大</option>
                  <option value="7">超巨</option>
                </select>
                <input class="rte-color" type="color" title="文字颜色" @input="setColor(($event.target as HTMLInputElement).value)" />
              </div>
              <div class="rte-group">
                <button class="rte-btn primary" title="插入本地图片" :disabled="sourceMode" @click="fileInputRef?.click()"><ImagePlus :size="15" /><span>插入图片</span></button>
                <button class="rte-btn" title="删除光标处图片" :disabled="sourceMode" @mousedown.prevent @click="removeSelectedImage()"><Trash2 :size="15" /></button>
              </div>
              <div class="rte-group">
                <button
                  class="rte-btn"
                  :class="{ active: sourceMode }"
                  :title="sourceMode ? '切换回富文本视图' : '切换到 HTML 源码视图'"
                  @mousedown.prevent
                  @click="toggleSourceMode"
                >
                  <Code2 :size="15" />
                  <span>{{ sourceMode ? '富文本' : '源码' }}</span>
                </button>
              </div>
              <input ref="fileInputRef" class="rte-file" type="file" accept="image/*" multiple @change="onPickImage" />
              <input ref="replaceInputRef" class="rte-file" type="file" accept="image/*" @change="onReplaceImage" />
            </div>

            <div v-show="!sourceMode" ref="editorRef" class="rte-editor" contenteditable="true" spellcheck="false" @input="onEditorInput"></div>
            <textarea
              v-if="sourceMode"
              v-model="sourceText"
              class="rte-source"
              spellcheck="false"
            ></textarea>

            <div v-if="chapterImages.length" class="image-strip">
              <span class="image-strip-label">
                <ImagePlus :size="14" />
                本章图片（点击定位到正文中该图的位置）
              </span>
              <div class="image-strip-items">
                <div v-for="key in chapterImages" :key="key" class="image-chip">
                  <button class="image-thumb" :title="'定位正文中的图片：' + (doc?.images[key]?.fileName || key.split('/').pop())" @click="locateImage(key)">
                    <img v-if="imageUrls[key]" :src="imageUrls[key]" alt="" />
                    <span v-else class="image-missing">缺失</span>
                  </button>
                  <div class="image-chip-actions">
                    <button class="chip-btn" title="在光标处再插入一张" @click="insertImageNode(key)">＋</button>
                    <button class="chip-btn" title="替换为本机图片" @click="replaceWithLocal(key)">换</button>
                    <button class="chip-btn" title="删除正文中该图片" @click="deleteImageAt(key)"><Trash2 :size="12" /></button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <footer class="edit-foot">
          <div class="export-options">
            <label class="opt">
              <span>格式</span>
              <select v-model="exportFormat">
                <option v-for="f in EXPORT_FORMATS" :key="f.value" :value="f.value">{{ f.label }}</option>
              </select>
            </label>
            <label class="opt checkbox">
              <input v-model="options.includeMetadata" type="checkbox" />
              <span>包含书名 / 作者</span>
            </label>
            <label class="opt checkbox">
              <input v-model="options.emptyLineAsParagraph" type="checkbox" />
              <span>保留空行</span>
            </label>
            <label class="opt">
              <span>行首前缀</span>
              <input v-model="options.linePrefix" class="opt-input" placeholder="无" style="width: 64px" />
            </label>
          </div>
          <div class="foot-actions">
            <span v-if="errorText" class="foot-error">{{ errorText }}</span>
            <span v-else class="foot-hint">{{ saveHint }}</span>
            <button
              class="edit-btn primary"
              :disabled="!canSaveBack || saving || exporting"
              :title="canSaveBack ? '' : '该格式不支持原地保存，请使用导出'"
              @click="doSave"
            >
              <Loader2 v-if="saving" :size="15" class="spin" />
              <Save v-else :size="15" />
              <span>保存</span>
            </button>
            <button class="edit-btn secondary" :disabled="exporting || saving" @click="doExport">
              <Loader2 v-if="exporting" :size="15" class="spin" />
              <Download v-else :size="15" />
              <span>导出</span>
            </button>
          </div>
        </footer>
      </template>
    </section>
  </div>
</template>

<style scoped>
.edit-overlay {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.42);
  animation: edit-fade 0.18s ease;
}
@keyframes edit-fade {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
.edit-panel {
  display: flex;
  flex-direction: column;
  width: min(1280px, 96vw);
  height: min(96vh, 1400px);
  border-radius: 14px;
  overflow: hidden;
  background: #fbfaf6;
  color: #2b2b2b;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.4);
  font-family: 'Segoe UI', 'Microsoft YaHei', sans-serif;
}
.edit-overlay.embedded {
  position: absolute;
  inset: 0;
  padding: 0;
  background: transparent;
}
.edit-panel.embedded {
  width: 100%;
  height: 100%;
  border-radius: 0;
  box-shadow: none;
}
.edit-head {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 50px;
  padding: 0 8px 0 16px;
  background: rgba(255, 255, 255, 0.82);
  border-bottom: 1px solid rgba(0, 0, 0, 0.08);
}
.edit-panel.embedded .edit-head {
  display: none;
}
.edit-head-title {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 14px;
  font-weight: 600;
  color: #2f6feb;
}
.edit-head-title span {
  max-width: 60vw;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.edit-close {
  margin-left: auto;
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: #555;
  cursor: pointer;
}
.edit-close:hover {
  background: rgba(0, 0, 0, 0.08);
}
.edit-state {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  font-size: 13px;
  color: #666;
}
.edit-state.error {
  color: #b23b3b;
  padding: 24px;
  text-align: center;
}
.meta-stats {
  padding: 4px 6px 8px;
  border-bottom: 1px dashed rgba(0, 0, 0, 0.08);
  margin-bottom: 4px;
  font-size: 11px;
  color: #8a8a8a;
  line-height: 1.4;
}
.edit-body {
  flex: 1;
  min-height: 0;
  display: flex;
}
.chapter-list {
  width: 210px;
  flex: 0 0 auto;
  overflow-y: auto;
  padding: 6px;
  border-right: 1px solid rgba(0, 0, 0, 0.06);
  background: #f7f6f1;
}
.chapter-item {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  box-sizing: border-box;
  padding: 5px 6px;
  border: none;
  border-radius: 6px;
  background: transparent;
  text-align: left;
  font-size: 12px;
  color: #3a3a3a;
  cursor: pointer;
  user-select: none;
}
.chapter-item:hover {
  background: rgba(47, 111, 235, 0.08);
}
.chapter-item.active {
  background: rgba(47, 111, 235, 0.16);
  color: #1e5fd0;
}
.chapter-row {
  position: relative;
  border-radius: 6px;
  touch-action: none;
}
.chapter-row.dragging {
  opacity: 0.45;
}
.chapter-row.drop-before {
  box-shadow: inset 0 2px 0 #2f6feb;
}
.chapter-row.drop-after {
  box-shadow: inset 0 -2px 0 #2f6feb;
}
.chapter-drag {
  cursor: grab;
  color: #9a9a9a;
}
.drag-ghost {
  position: fixed;
  z-index: 80;
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: 210px;
  padding: 5px 8px;
  border-radius: 6px;
  background: rgba(47, 111, 235, 0.92);
  color: #fff;
  font-size: 12px;
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.25);
  pointer-events: none;
  opacity: 0.95;
}
.drag-ghost .chapter-drag {
  color: rgba(255, 255, 255, 0.7);
}
.drag-ghost-name {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.chapter-ops {
  display: none;
  align-items: center;
  gap: 2px;
  padding: 0 4px 4px;
}
.chapter-row:hover .chapter-ops {
  display: flex;
}
.op-btn {
  flex: 0 0 auto;
  width: 22px;
  height: 20px;
  border: 1px solid rgba(0, 0, 0, 0.1);
  border-radius: 5px;
  background: #fff;
  color: #555;
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
}
.op-btn:hover {
  border-color: rgba(47, 111, 235, 0.4);
  color: #2f6feb;
  background: #eef4fe;
}
.op-btn.danger:hover {
  border-color: rgba(214, 63, 63, 0.5);
  color: #d63f3f;
  background: #fdeeee;
}
.op-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.chapter-drag {
  flex: 0 0 auto;
  color: #b7b7b7;
  font-size: 12px;
  cursor: grab;
}
.chapter-hint {
  padding: 0 6px 6px;
  font-size: 10.5px;
  color: #a9a9a9;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.history-ops {
  display: inline-flex;
  gap: 4px;
}
.chapter-no {
  flex: 0 0 auto;
  min-width: 18px;
  font-size: 11px;
  color: #9a9a9a;
  text-align: right;
}
.chapter-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.editor {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  padding: 10px 12px;
  gap: 6px;
}
.chapter-title-input {
  height: 30px;
  padding: 0 9px;
  border: 1px solid #d4d0c4;
  border-radius: 7px;
  background: #fff;
  font-size: 14px;
  font-weight: 600;
  color: #2b2b2b;
}
.rte-editor {
  flex: 1 1 auto;
  min-height: 200px;
  width: 100%;
  box-sizing: border-box;
  padding: 10px 12px;
  border: 1px solid #d4d0c4;
  border-radius: 7px;
  background: #fff;
  overflow-y: auto;
  overflow-x: hidden;
  font-family: 'Songti SC', 'SimSun', 'Georgia', serif;
  font-size: 13.5px;
  line-height: 1.7;
  color: #2b2b2b;
  outline: none;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.rte-editor:focus,
.chapter-title-input:focus {
  border-color: #2f6feb;
}
.rte-source {
  flex: 1 1 auto;
  min-height: 200px;
  width: 100%;
  box-sizing: border-box;
  padding: 10px 12px;
  border: 1px solid #d4d0c4;
  border-radius: 7px;
  background: #fbfbf8;
  overflow: auto;
  resize: none;
  font-family: 'Cascadia Code', 'Consolas', 'Menlo', monospace;
  font-size: 12.5px;
  line-height: 1.6;
  color: #2b2b2b;
  outline: none;
  white-space: pre;
  tab-size: 2;
}
.rte-source:focus {
  border-color: #2f6feb;
  background: #fff;
}
.rte-editor:empty::before {
  content: '开始编辑正文…';
  color: #aaa;
}
.rte-editor p {
  margin: 0.4em 0;
  text-indent: 2em;
}
.rte-editor h1 {
  font-size: 1.6em;
  line-height: 1.4;
  margin: 0.6em 0 0.4em;
}
.rte-editor h2 {
  font-size: 1.35em;
  line-height: 1.4;
  margin: 0.6em 0 0.4em;
}
.rte-editor h3 {
  font-size: 1.15em;
  line-height: 1.4;
  margin: 0.5em 0 0.3em;
}
.rte-editor img {
  display: block;
  box-sizing: border-box;
  max-width: 100%;
  height: auto;
  padding: 2px;
  margin: 0.4em auto;
  border: 1px dashed #b9c4d8;
  border-radius: 6px;
  background: #f4f7fc;
  cursor: pointer;
}
.rte-editor img:hover {
  border-color: #2f6feb;
  box-shadow: 0 0 0 2px rgba(47, 111, 235, 0.18);
}
.rte-editor img.img-flash {
  animation: img-flash 1.2s ease;
}
@keyframes img-flash {
  0% {
    box-shadow: 0 0 0 0 rgba(47, 111, 235, 0.65);
    border-color: #2f6feb;
  }
  100% {
    box-shadow: 0 0 0 10px rgba(47, 111, 235, 0);
    border-color: #b9c4d8;
  }
}
.rte-editor img[src=''] {
  min-width: 80px;
  min-height: 40px;
}
.rte-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  padding: 5px 6px;
  border: 1px solid #dcd7c9;
  border-radius: 8px;
  background: #f7f6f1;
}
.rte-group {
  display: flex;
  align-items: center;
  gap: 2px;
  padding-right: 4px;
  margin-right: 0;
  border-right: 1px solid rgba(0, 0, 0, 0.08);
}
.rte-group:last-child {
  border-right: none;
}
.rte-group.rte-undo {
  gap: 1px;
  padding-right: 4px;
  margin-right: 0;
}
.rte-btn.rte-arrow {
  min-width: 22px;
  padding: 0 2px;
  font-size: 14px;
}
.rte-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  min-width: 26px;
  height: 26px;
  padding: 0 5px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: #444;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}
.rte-btn:hover {
  background: rgba(47, 111, 235, 0.1);
  border-color: rgba(47, 111, 235, 0.3);
}
.rte-btn.primary {
  color: #1e5fd0;
  border-color: rgba(47, 111, 235, 0.4);
  background: rgba(47, 111, 235, 0.08);
}
.rte-btn.active {
  color: #fff;
  border-color: #2f6feb;
  background: #2f6feb;
}
.rte-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.rte-strike {
  text-decoration: line-through;
}
.rte-select {
  height: 26px;
  max-width: 92px;
  padding: 0 2px;
  border: 1px solid #d4d0c4;
  border-radius: 6px;
  background: #fff;
  font-size: 12px;
  color: #444;
}
.rte-color {
  width: 26px;
  height: 26px;
  padding: 0;
  border: 1px solid #d4d0c4;
  border-radius: 6px;
  background: #fff;
  cursor: pointer;
}
.rte-file {
  display: none;
}
.image-strip {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 0 0 auto;
}
.image-strip-label {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: #777;
}
.image-strip-items {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  padding-bottom: 2px;
}
.image-chip {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
}
.image-thumb {
  flex: 0 0 auto;
  width: 52px;
  height: 52px;
  padding: 0;
  border: 1px solid #d4d0c4;
  border-radius: 7px;
  overflow: hidden;
  background: #fff;
  cursor: pointer;
}
.image-thumb:hover {
  border-color: #2f6feb;
}
.image-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.image-missing {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  font-size: 11px;
  color: #b23b3b;
}
.image-chip-actions {
  display: flex;
  gap: 3px;
}
.chip-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 20px;
  padding: 0 4px;
  border: 1px solid #d4d0c4;
  border-radius: 5px;
  background: #fff;
  color: #666;
  font-size: 11px;
  cursor: pointer;
}
.chip-btn:hover {
  border-color: #2f6feb;
  color: #1e5fd0;
}
.edit-foot {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 10px 16px;
  border-top: 1px solid rgba(0, 0, 0, 0.08);
  background: #f4f2ec;
  flex-wrap: wrap;
}
.export-options {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  font-size: 12px;
  color: #666;
}
.opt {
  display: flex;
  align-items: center;
  gap: 6px;
}
.opt select,
.opt-input {
  height: 28px;
  padding: 0 8px;
  border: 1px solid #d4d0c4;
  border-radius: 7px;
  background: #fff;
  font-size: 12.5px;
  color: #2b2b2b;
}
.opt.checkbox {
  gap: 4px;
  cursor: pointer;
}
.foot-actions {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 10px;
}
.foot-error {
  max-width: 34vw;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 12px;
  color: #b23b3b;
}
.edit-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 16px;
  border: 1px solid #2f6feb;
  border-radius: 8px;
  background: #2f6feb;
  color: #fff;
  font-size: 13px;
  cursor: pointer;
}
.edit-btn.primary {
  font-weight: 600;
}
.foot-hint {
  max-width: 30vw;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 12px;
  color: #7a8296;
}
.dirty-dot {
  margin-left: 4px;
  font-size: 11px;
  line-height: 1;
  color: #e08a1e;
}
.edit-btn:hover:not(:disabled) {
  background: #255dc9;
}
.edit-btn:disabled {
  opacity: 0.6;
  cursor: default;
}
.edit-btn.secondary {
  border-color: #cfd6e3;
  background: #fff;
  color: #354052;
}
.edit-btn.secondary:hover:not(:disabled) {
  border-color: #2f6feb;
  background: #f2f6ff;
  color: #2f6feb;
}
.spin {
  animation: edit-spin 1s linear infinite;
}
@keyframes edit-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>