<script setup lang="ts">
/**
 * ReaderApp —— 独立阅读窗口的主容器组件。
 *
 * 职责概览：
 * 1. 根据窗口参数（书籍路径 / 书籍 id）加载并打开书籍。
 * 2. 管理阅读窗口的“外壳”交互：顶部工具栏、底部翻页栏、目录侧栏、
 *    阅读样式面板、朗读面板（TTS）的显示与自动隐藏。
 * 3. 处理窗口级事件：键盘翻页、鼠标热区、指针点击收起浮层、
 *    无边框窗口的拖拽 / 双击最大化 / 关闭。
 * 4. 与书库联动：保存阅读进度、记录元信息、抓取封面、关闭时回传进度。
 *
 * 拆分说明（渐进式重构后的现状）：
 * - 主题 / 字体等纯逻辑：core/useReaderTheme.ts、core/useReaderFonts.ts
 * - 目录侧栏：components/ReaderSidebar.vue
 * - 阅读样式面板：components/ReaderStylePanel.vue
 * - 朗读控制面板 + 悬浮球：components/TtsDock.vue
 * 本组件仍持有这些子组件需要的“受控状态”，作为单一状态源。
 */
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { Bookmark as BookmarkIcon, Check, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Copy, Headphones, ListTree, Highlighter, Pause, RotateCcw, Type, X } from 'lucide-vue-next'
import WindowControls from './components/WindowControls.vue'
import ReaderSidebar from './components/ReaderSidebar.vue'
import ReaderStylePanel from './components/ReaderStylePanel.vue'
import TtsDock from './components/TtsDock.vue'
import { useTts } from './core/useTts'
import { rendererDocuments } from './core/reader'
import { useReaderTheme } from './core/useReaderTheme'
import { useReaderFonts } from './core/useReaderFonts'
import { touchBook, setBookCover, setBookProgress, setBookMeta } from './core/useLibrary'
import { bookInfo, chapterLabel, closeBook, copyCfiOfSelection, error, goToFraction, goToHref, loading, openBook, percentLabel, pdfMode, progress, tocEntries, activeTocKey, refreshActiveToc, turnPage, viewRef, goToSection, hasNextSection, hasPrevSection, pagePair, clearHighlight, rebuildAndReloadCurrentBook, setActiveBookId, bookmarksOf, toggleBookmarkAtCurrent, removeBookmark, goToBookmark, isAtBookmark, bookmarkedTocKeys, relocateTick, selectionPopup, copySelection, beginHighlightSelection, cancelHighlightSelection, setHighlightColor, confirmHighlightSelection, HIGHLIGHT_COLORS, highlightsOf, removeHighlight, goToHighlight, setHighlightColorOf } from './core/useReader'
import type { Bookmark, HighlightMark } from './core/useReader'
import { buildWindowToken, destroyCurrentWindow, listenBookUpdated, readerBookParams } from './core/windows'

// ============================ 窗口参数与标识 ============================
// 从窗口 URL / label 中解析出要打开的书籍路径与 id，并生成本窗口的状态令牌。
const params = readerBookParams()
const bookPath = params?.path ?? ''
const bookId = params?.id ?? ''
const token = buildWindowToken('reader-state')
setActiveBookId(bookId)

// ============================ 基础 UI 状态 ============================
// 渲染宿主（书籍内容会挂载到这里）、侧栏开关、CFI 复制提示气泡。
const host = ref<HTMLElement | null>(null)
const showSidebar = ref(false)
const sidebarTab = ref<'toc' | 'bookmark' | 'highlight'>('toc')
const cfiTip = ref('')

const bookmarks = computed(() => bookmarksOf(bookId))
const highlightMarks = computed<HighlightMark[]>(() => highlightsOf(bookId))

function onGoHighlight(mark: HighlightMark) {
  void goToHighlight(mark)
}

function onRemoveHighlight(id: string) {
  removeHighlight(id, bookId)
}

function onRecolorHighlight(id: string, color: string) {
  setHighlightColorOf(id, color, bookId)
}
const bookmarkedTocKeysSet = computed(() => {
  if (!readerReady.value) return new Set<number>()
  return bookmarkedTocKeys(bookId)
})
const bookmarkActive = computed(() => {
  void relocateTick.value
  return bookmarks.value.some((b) => isAtBookmark(b.loc))
})

function onToggleBookmark() {
  const added = toggleBookmarkAtCurrent(bookId)
  if (added && !showSidebar.value) {
    sidebarTab.value = 'bookmark'
    showSidebar.value = true
  }
}

function onGoBookmark(bookmark: Bookmark) {
  void goToBookmark(bookmark)
}

function onRemoveBookmark(id: string) {
  removeBookmark(bookId, id)
}

// ============================ 朗读（TTS）相关 ============================
// 面板 / 声音列表 / 错误提示 的开关，以及从 useTts 解构出的播放状态与动作。
const ttsPanelOpen = ref(false)
const ttsVoiceOpen = ref(false)
const { ttsVoicesList, ttsVoice, ttsRate, ttsSpeaking, ttsPlaying, ttsError, ttsCurrentText, ttsProgress, ttsRateOptions, ttsReminder, ttsReminderText, ttsReminderVisible, startSpeak, pauseSpeak, stopSpeak, speakFromBlock, resumeSpeak, setTtsVoice, setTtsRate, loadSystemVoices, clearReminder } = useTts()

/** 当前所选发音人的展示名称，用于朗读面板的“声音”按钮提示。 */
const ttsVoiceLabel = computed(() => ttsVoicesList.value.find((v) => v.short === ttsVoice.value)?.label ?? '声音')

/** 语速滑块索引：把实际语速值映射为滑块的 0~6 档位，找不到时默认到中间档。 */
const ttsRateIndex = computed(() => {
  const i = ttsRateOptions.findIndex((r) => r.value === ttsRate.value)
  return i >= 0 ? i : 2
})

// 朗读错误提示浮层的开关，一旦出现错误自动展开。
const ttsErrorOpen = ref(false)
watch(ttsError, (val) => {
  ttsErrorOpen.value = !!val
})

/** 选择发音人：更新本地状态、持久化到 TTS 设置，并关闭声音选择列表。 */
function onVoicePick(short: string) {
  ttsVoice.value = short
  setTtsVoice(short)
  ttsVoiceOpen.value = false
}

/** 处理语速滑块输入：根据滑块索引取对应语速值，并持久化。 */
function onRateInput(e: Event) {
  const value = ttsRateOptions[Number((e.target as HTMLInputElement).value)]?.value
  if (!value) return
  ttsRate.value = value
  setTtsRate(value)
}

/** 底部工具栏的朗读按钮：正在朗读则暂停；否则继续朗读已记忆的位置，或从头开始朗读。 */
function onTtsToggle() {
  if (ttsSpeaking.value) {
    pauseSpeak()
    return
  }
  ttsPanelOpen.value = true
  if (!ttsVoice.value) ttsVoice.value = ttsVoicesList.value[0]?.short ?? ''
  // 暂停时已记住位置：再次点播放应从该句续读，而不是回到当前页首句重读。
  if (ttsReminder.value) {
    void resumeSpeak()
    return
  }
  void startSpeak()
}

// ============================ 工具栏 / 底栏 / 样式面板 状态 ============================
// toolbarVisible / footerVisible 控制顶部工具栏与底部翻页栏的显隐；
// stylePanelOpen 控制阅读样式面板，styleTab 记录当前页签（主题 / 排版）。
const toolbarVisible = ref(false)
const toolbarPinned = ref(false)
const footerVisible = ref(false)
const stylePanelOpen = ref(false)
const styleTab = ref<'theme' | 'layout'>('theme')

// 从主题 composable 取主模板真正需要的三样东西：明暗标记、主题 CSS 变量、正文背景。
const { uiDark, themeVars, viewerBackground } = useReaderTheme()

// 字体 composable 中主组件只需要刷新系统字体（打开样式面板时重新拉取）。
const { refreshSystemFonts } = useReaderFonts()

/** 切换阅读样式面板；打开时刷新系统字体列表，保证字体选项是最新的。 */
function toggleStylePanel() {
  stylePanelOpen.value = !stylePanelOpen.value
  if (stylePanelOpen.value) refreshSystemFonts()
}

// ============================ 工具栏 / 底栏 的自动显隐 ============================
// 核心机制：鼠标靠近窗口顶部/底部热区时显示，离开后延迟隐藏（避免抖动）。
let hideTimer: ReturnType<typeof setTimeout> | null = null
let footerHideTimer: ReturnType<typeof setTimeout> | null = null

/** 顶部“热区”高度（px）：鼠标进入窗口顶部这个范围内，就应显示工具栏。 */
const HOT_ZONE = 66
/** 顶部左右两端的“工具区”宽度（px）：靠近左上/右上角也视为要显示工具栏。 */
const TOOL_ZONE = 220
/** 底部“热区”高度（px）：鼠标进入窗口底部这个范围内，就应显示翻页栏。 */
const FOOTER_HOT_ZONE = 66

/** 显示底部翻页栏，同时取消任何待执行的隐藏定时器。 */
function showFooter() {
  if (footerHideTimer) {
    clearTimeout(footerHideTimer)
    footerHideTimer = null
  }
  footerVisible.value = true
}

/** 安排延迟隐藏底部翻页栏（260ms 后），期间再次进入会被 showFooter 取消。 */
function scheduleHideFooter() {
  if (footerHideTimer) clearTimeout(footerHideTimer)
  footerHideTimer = setTimeout(() => {
    footerVisible.value = false
    footerHideTimer = null
  }, 260)
}

/** 判断坐标是否落在正文区域的“底部热区”（用于触发显示翻页栏）。 */
function nearViewerBottom(clientX: number, clientY: number) {
  const rect = viewerEl.value?.getBoundingClientRect()
  if (!rect) return false
  return clientX >= rect.left && clientX <= rect.right && clientY >= rect.bottom - FOOTER_HOT_ZONE && clientY <= rect.bottom + 6
}

/** 显示工具栏，并取消待执行的隐藏定时器。 */
function showToolbar() {
  if (hideTimer) {
    clearTimeout(hideTimer)
    hideTimer = null
  }
  toolbarVisible.value = true
}

/** 安排延迟隐藏工具栏；若工具栏被“固定”（toolbarPinned）则跳过不隐藏。 */
function scheduleHideToolbar() {
  if (toolbarPinned.value) return
  if (hideTimer) clearTimeout(hideTimer)
  hideTimer = setTimeout(() => {
    toolbarVisible.value = false
    hideTimer = null
  }, 260)
}

// 工具栏 / 翻页栏 / 正文区域 的 DOM 引用，用于命中测试判断鼠标是否位于其内部。
const toolbarEl = ref<HTMLElement | null>(null)
const footerEl = ref<HTMLElement | null>(null)
const viewerEl = ref<HTMLElement | null>(null)

// 最近一次鼠标坐标，供需要主动命中测试的地方复用（如探测正文 iframe 文档）。
let lastMouseX = 0
let lastMouseY = 0

/** 判断坐标是否落在正文区域的“顶部热区”（用于触发显示工具栏）。 */
function nearViewerTop(clientX: number, clientY: number) {
  const rect = viewerEl.value?.getBoundingClientRect()
  if (!rect) return false
  return clientX >= rect.left && clientX <= rect.right && clientY >= rect.top - 6 && clientY <= rect.top + HOT_ZONE
}

/**
 * 窗口级鼠标移动的核心逻辑：记录坐标并据此决定工具栏 / 翻页栏的显隐。
 * 触发显示的几种情况：靠近顶部、靠近底部、鼠标在工具栏按钮上、靠近顶部左右两端。
 * 其余情况都走“延迟隐藏”。
 */
function onWindowMouseMove(e: MouseEvent) {
  lastMouseX = e.clientX
  lastMouseY = e.clientY

  if (showSidebar.value) {
    toolbarVisible.value = false
    footerVisible.value = false
    toolbarPinned.value = false
    return
  }

  const target = e.target as Node | null
  const inFooter = footerEl.value?.contains(target) === true
  const atBottom = inFooter || nearViewerBottom(e.clientX, e.clientY)
  const atTop = nearViewerTop(e.clientX, e.clientY)
  const inToolbarButtons = toolbarEl.value?.querySelector('.tb-left')?.contains(target) === true || toolbarEl.value?.querySelector('.window-controls')?.contains(target) === true
  const rect = viewerEl.value?.getBoundingClientRect()
  const nearLeftOrRight = !!rect && e.clientY >= rect.top - 6 && e.clientY <= rect.top + HOT_ZONE && ((e.clientX >= rect.left && e.clientX <= rect.left + TOOL_ZONE) || (e.clientX >= rect.right - TOOL_ZONE && e.clientX <= rect.right))

  if (atTop || atBottom || inToolbarButtons || nearLeftOrRight) {
    showToolbar()
    showFooter()
    return
  }

  scheduleHideToolbar()
  scheduleHideFooter()
}

/** 正文区域（可能是内嵌 iframe 文档）的 mousemove：更新坐标后复用窗口级逻辑。 */
function onReaderMouseMove(e: MouseEvent) {
  lastMouseX = e.clientX
  lastMouseY = e.clientY
  onWindowMouseMove(e)
}

/** 鼠标离开窗口（relatedTarget 为空，说明真正移出了应用区域）时隐藏工具栏。 */
function onWindowMouseOut(e: MouseEvent) {
  if (!e.relatedTarget) scheduleHideToolbar()
}

/** 窗口失焦时，把工具栏与翻页栏都收起，避免残留在前台。 */
function onWindowBlur() {
  toolbarVisible.value = false
  footerVisible.value = false
}

// ============================ 指针点击：收起浮层 / 清除高亮 ============================
// 用于记录已监听过事件的文档（正文可能来自多个内嵌 iframe 文档）。
const listeningDocs = new Set<Document>()

/**
 * 全局指针按下处理（在 document 捕获阶段监听）：
 * - 点击侧栏内或各类控件（工具栏按钮 / 样式面板 / 朗读面板）时不处理；
 * - 否则收起侧栏、样式面板、朗读面板；
 * - 若点击发生在正文区域，且不是点击高亮文字、也未在朗读中，则清除当前高亮。
 */
function onReaderPointerDown(e?: Event) {
  const target = e?.target as Node | null
  const path = e?.composedPath?.() ?? []
  const inSidebar = !!(target && sidebarEl.value?.el?.contains(target))
  const inControl = path.some((n) => Boolean((n as Element)?.closest?.('.tb, .style-panel, .tts-dock, .tts-reminder, .tts-voice-panel')))
  if (inSidebar) return
  if (inControl) return
  if (showSidebar.value) showSidebar.value = false
  if (stylePanelOpen.value) stylePanelOpen.value = false
  if (ttsPanelOpen.value) {
    ttsVoiceOpen.value = false
    ttsErrorOpen.value = false
    if (ttsSpeaking.value) ttsPanelOpen.value = false
  }
  const viewer = viewerEl.value
  const ownerDoc = target ? target.ownerDocument : null
  const fromDoc = !!ownerDoc && rendererDocuments().includes(ownerDoc)
  const inViewer = fromDoc || !!(target && viewer?.contains(target)) || path.some((n) => n === viewer)
  if (!inViewer) return
  const hl = target && (target as Element).closest?.('.hr-hl-now')
  // 暂停时会记住朗读位置（ttsReminder 有值）：此时点击正文不应清除高亮与记忆，
  // 以保证暂停后再次播放能从原句续读。仅当没有记忆位置时才清理残留高亮。
  if (!hl && !ttsSpeaking.value && !ttsReminder.value) clearHighlight()
}

/** 给某个（可能是内嵌的）文档绑定阅读所需的事件，重复绑定会被 listeningDocs 去重。 */
function bindReaderEvents(doc: Document | null) {
  if (!doc || listeningDocs.has(doc)) return
  listeningDocs.add(doc)
  doc.addEventListener('mousemove', onReaderMouseMove)
  doc.addEventListener('mouseleave', scheduleHideToolbar)
  doc.addEventListener('pointerdown', onReaderPointerDown)
}

/** 解绑此前在所有已知文档上绑定的事件并清空记录（用于重新发现文档或卸载时）。 */
function unbindReaderEvents() {
  for (const doc of listeningDocs) {
    doc.removeEventListener('mousemove', onReaderMouseMove)
    doc.removeEventListener('mouseleave', scheduleHideToolbar)
    doc.removeEventListener('pointerdown', onReaderPointerDown)
  }
  listeningDocs.clear()
}

// 周期性探测正文文档的定时器：正文 iframe 可能是异步创建 / 重新渲染的。
let readerWatchTimer: ReturnType<typeof setInterval> | null = null

/**
 * 定时（400ms）发现并绑定正文相关的文档：
 * - rendererDocuments() 返回渲染层已知的文档；
 * - 通过 elementFromPoint + getRootNode 探测当前鼠标位置可能落在的 iframe 文档；
 * - 兜底遍历宿主内所有 iframe 的 contentDocument。
 * 发现的文档统一交给 bindReaderEvents 绑定（内部有去重）。
 */
function watchReaderDocs() {
  if (readerWatchTimer) return
  readerWatchTimer = setInterval(() => {
    if (!host.value) return
    const docs: Document[] = []
    for (const doc of rendererDocuments()) {
      if (doc) docs.push(doc)
    }
    try {
      const inside = document.elementFromPoint(lastMouseX, lastMouseY)
      const doc = inside?.getRootNode()
      if (doc instanceof Document && doc !== document) docs.push(doc)
    } catch {
      /* 忽略 */
    }
    const total = host.value.querySelectorAll('iframe')
    total.forEach((f) => {
      try {
        if (f.contentDocument) docs.push(f.contentDocument)
      } catch {
        /* 跨域时忽略 */
      }
    })
    docs.forEach(bindReaderEvents)
  }, 400)
}

// ============================ 无边框窗口：拖拽 / 双击最大化 / 播放控制 ============================
const tauriWindow = getCurrentWindow()

/** 在空白区域按下鼠标左键时，交给 Tauri 执行原生窗口拖动（跳过按钮/输入等可交互元素）。 */
async function startDragging(e: MouseEvent) {
  if (e.button !== 0) return
  const target = e.target as HTMLElement | null
  if (target?.closest('button, input, a, .no-drag')) return
  e.preventDefault()
  try {
    await tauriWindow.startDragging()
  } catch {
    /* 拖动不可用（如浏览器调试环境）时忽略 */
  }
}

/** 双击空白区域时切换窗口最大化 / 还原（同样跳过可交互元素）。 */
async function onToolbarDoubleClick(e: MouseEvent) {
  const target = e.target as HTMLElement | null
  if (target?.closest('button, input, a, .no-drag')) return
  try {
    await tauriWindow.toggleMaximize()
  } catch {
    /* 忽略 */
  }
}

// ============================ 键盘快捷键 ============================
/**
 * 全局键盘处理：
 * - 侧栏打开时按 Esc 关闭侧栏（优先处理并拦截）；
 * - 书籍就绪后：右/下方向键、PageDown、空格翻到下一页；左/上方向键、PageUp 翻到上一页。
 */
function handleKey(e: KeyboardEvent) {
  // 侧栏打开时按 Esc 关闭侧栏（优先处理并拦截）
  if (e.key === 'Escape' && showSidebar.value) {
    e.preventDefault()
    showSidebar.value = false
    return
  }
  if (!readerReady.value) return
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' ') {
    e.preventDefault()
    turnPage(true)
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') {
    e.preventDefault()
    turnPage(false)
  }
}

// ============================ 书籍加载与阅读位置 / 书库同步 ============================
/** 从 localStorage 读取某本书上次的阅读位置（PDF 为 fraction，EPUB 为 location），失败时返回 null。 */
function readSavedLocation(id: string): unknown | null {
  try {
    const raw = localStorage.getItem(`hreader:loc:${id}`)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

// 当前正在保存进度的书籍 id；为空表示尚未成功打开书籍，此时不写进度。
let savingId: string | null = null

/** 打开书籍：等待宿主挂载，读取上次位置，调用 openBook，成功后更新书库记录并同步进度/元信息。 */
async function loadBook() {
  if (!bookPath) return
  if (!host.value) await nextTick()
  if (!host.value) return
  const loc = readSavedLocation(bookId)
  const ok = await openBook(bookPath, host.value, loc, token, bookId)
  if (ok) {
    savingId = bookId
    touchBook(bookId)
    syncLibraryProgress()
    syncLibraryMeta()
  }
}

/** 把当前书籍的标题 / 作者写入书库元信息。 */
function syncLibraryMeta() {
  if (!bookId) return
  setBookMeta(bookId, {
    title: bookInfo.value.title,
    author: bookInfo.value.author,
  })
}

/** 抓取当前封面（blob URL）并转为 data URL 存入书库，便于书库列表长期展示；失败则忽略。 */
async function captureCover() {
  if (!bookId) return
  const blobUrl = bookInfo.value.coverUrl
  if (!blobUrl) return
  try {
    const blob = await (await fetch(blobUrl)).blob()
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result ?? ''))
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(blob)
    })
    if (dataUrl) setBookCover(bookId, dataUrl)
  } catch {
    /* 封面读取失败时忽略 */
  }
}

/** 把当前阅读进度写入书库记录（仅在书籍已成功打开时）。 */
function syncLibraryProgress() {
  if (!savingId) return
  setBookProgress(savingId, progress.value)
}

// 封面 URL 出现后自动抓取并持久化。
watch(
  () => bookInfo.value.coverUrl,
  (url) => {
    if (url) void captureCover()
  },
)

// 阅读进度变化时实时同步到书库。
watch(
  () => progress.value,
  () => {
    if (savingId) setBookProgress(savingId, progress.value)
  },
)

/** 关闭朗读面板：同时收起声音列表并停止朗读。 */
function closeTtsPanel() {
  ttsPanelOpen.value = false
  ttsVoiceOpen.value = false
  stopSpeak()
}

/** 点击窗口关闭按钮：先把进度回传书库，再销毁当前阅读窗口。 */
async function onReadingClose() {
  flushToLibrary()
  await destroyCurrentWindow()
}

/** 复制当前选中文本的 CFI，并短暂显示一个提示气泡反馈成功 / 提示先选中文字。 */
async function onCopyCfi() {
  const cfi = await copyCfiOfSelection()
  cfiTip.value = cfi ? `已复制 CFI：${cfi}` : '请先在正文中选中一段文字'
  setTimeout(() => (cfiTip.value = ''), 3000)
}
/** 复制选中文本 */
async function onCopySelection() {
  await copySelection()
}

/** 确认对选中文本进行高亮 */
async function onConfirmHighlight() {
  await confirmHighlightSelection()
}

/** 底部进度条拖动：把 0~1000 的滑块值换算为 0~1 的比例并跳转。 */
async function onSeek(e: Event) {
  const value = Number((e.target as HTMLInputElement).value) / 1000
  await goToFraction(value)
}

// 当前页文本（形如 “3 / 120”），由定时器周期性刷新。
const pageText = ref('')
let pageTicker: ReturnType<typeof setInterval> | null = null

// 周期性把阅读位置写入 localStorage 的定时器。
let saveTicker: ReturnType<typeof setInterval> | null = null

/** 书籍是否已经就绪可读：持有视图实例或处于 PDF 模式。 */
const readerReady = computed(() => !!viewRef.value || pdfMode.value)

/** 把当前阅读位置持久化到 localStorage：PDF 存 fraction，EPUB 存 view 的 lastLocation。 */
function saveCurrentLocation() {
  if (!savingId || (!viewRef.value && !pdfMode.value)) return
  if (pdfMode.value) {
    try {
      localStorage.setItem(`hreader:loc:${savingId}`, JSON.stringify({ fraction: progress.value }))
    } catch {
      /* 存储失败时忽略 */
    }
    return
  }
  const view = viewRef.value as unknown as { lastLocation?: unknown }
  const loc = view.lastLocation
  if (!loc) return
  try {
    localStorage.setItem(`hreader:loc:${savingId}`, JSON.stringify(loc))
  } catch {
    /* 存储失败时忽略 */
  }
}

/** 关闭 / 离开时把进度回传书库，并向主窗口广播“书库已变更”事件，触发列表刷新。 */
function flushToLibrary() {
  saveCurrentLocation()
  if (savingId) setBookProgress(savingId, progress.value)
  void getCurrentWindow().emitTo('main', 'hreader:library-changed', {
    id: savingId ?? '',
    progress: progress.value,
  })
}

/** 根据当前分页信息刷新底部 / 页面指示器显示的页码文本。 */
function syncPageText() {
  if (!readerReady.value) {
    pageText.value = ''
    return
  }
  let page = 0
  let pages = 0
  try {
    const pair = pagePair()
    page = pair.page
    pages = pair.pages
  } catch {
    // paginator 的 overlayer 等内部结构在渲染早期可能尚未就绪，
    // 此时读取页码会抛错；静默跳过，等下一轮 tick 再刷新即可。
    return
  }
  pageText.value = pages > 0 ? `${page} / ${pages}` : ''
}

// 视图实例变化（如切换文档）时立即刷新页码文本。
watch(
  viewRef,
  () => {
    syncPageText()
  },
  { immediate: true },
)

// ============================ 目录：高亮章节滚动定位 ============================
// 侧栏组件实例引用；通过子组件 defineExpose 暴露的 el 访问其内部 aside DOM。
const sidebarEl = ref<{ el: HTMLElement | null } | null>(null)

/** 侧栏打开时，把当前激活的目录项平滑滚动到可视区中部。 */
async function scrollActiveTocIntoView() {
  if (!showSidebar.value) return
  await nextTick()
  const root = sidebarEl.value?.el
  if (!root) return
  const item = root.querySelector<HTMLElement>('.toc-item.active')
  if (!item) return
  item.scrollIntoView({ block: 'center', behavior: 'smooth' })
}

// 激活章节变化时滚动定位。
watch(activeTocKey, () => {
  void scrollActiveTocIntoView()
})

// 侧栏打开时：刷新激活章节并滚动定位。
watch(showSidebar, (open) => {
  if (open) {
    refreshActiveToc()
    void scrollActiveTocIntoView()
    toolbarVisible.value = false
    footerVisible.value = false
    toolbarPinned.value = false
    selectionPopup.value.visible = false
  }
})

// 侧栏打开期间周期性刷新激活章节（滚动阅读时会变化）。
let tocTicker: ReturnType<typeof setInterval> | null = null

// Tauri“关闭窗口请求”的取消监听函数。
let unlistenClose: (() => void) | null = null

// “书籍内容已更新”事件的取消监听函数（编辑器保存后触发重新加载）。
let unlistenBookUpdated: (() => void) | null = null

// ============================ 生命周期：挂载即开始监听与加载，卸载时清理全部资源 ============================
onMounted(() => {
  // 键盘：全局快捷键（翻页 / Esc 关侧栏）。
  window.addEventListener('keydown', handleKey)
  // 鼠标移动：主窗口层面驱动工具栏 / 翻页栏的热区显隐。
  window.addEventListener('mousemove', onWindowMouseMove)
  // 鼠标移出窗口：真正离开应用区域时隐藏工具栏。
  window.addEventListener('mouseout', onWindowMouseOut)
  // 指针按下：捕获阶段监听（true），确保能先于正文内部逻辑收到事件，用于收起浮层 / 清除高亮。
  document.addEventListener('pointerdown', onReaderPointerDown, true)
  // 窗口失焦：把工具栏与翻页栏收起，避免残留。
  window.addEventListener('blur', onWindowBlur)

  // 启动定时探测正文 iframe 文档，并给它们绑定鼠标 / 指针事件（每 400ms 一次）。
  watchReaderDocs()

  // 每 400ms 刷新一次底部页码文本（分页可能随布局变化）。
  pageTicker = setInterval(syncPageText, 400)

  // 每 700ms 刷新一次当前激活章节（仅在侧栏打开时才真正执行）。
  tocTicker = setInterval(() => {
    if (showSidebar.value) refreshActiveToc()
  }, 700)

  // 每 1500ms 把当前阅读位置写入 localStorage，防止意外退出丢失位置。
  saveTicker = setInterval(saveCurrentLocation, 1500)

  // 订阅 Tauri 的“窗口关闭请求”：关闭前先把进度回传书库；保存取消监听函数以便卸载时移除。
  void getCurrentWindow()
    .onCloseRequested(() => {
      flushToLibrary()
    })
    .then((un) => {
      unlistenClose = un
    })

  // 加载系统可用的 TTS 发音人列表。
  loadSystemVoices()

  // 订阅“书籍内容已更新”：编辑器保存后重建缓存副本并重新加载当前书。
  void listenBookUpdated((payload) => {
    if (!bookId || payload.id !== bookId) return
    void rebuildAndReloadCurrentBook()
  }).then((un) => {
    unlistenBookUpdated = un
  })

  // 读取窗口参数对应的书籍并打开（异步，不阻塞挂载流程）。
  void loadBook()
})
onBeforeUnmount(() => {
  // 移除所有 window / document 级别的事件监听（与 onMounted 一一对应）。
  window.removeEventListener('keydown', handleKey)
  window.removeEventListener('mousemove', onWindowMouseMove)
  window.removeEventListener('mouseout', onWindowMouseOut)
  document.removeEventListener('pointerdown', onReaderPointerDown, true)
  // 窗口失焦监听：添加时未传捕获参数，移除时也保持一致（默认冒泡阶段）。
  window.removeEventListener('blur', onWindowBlur)

  // 取消 Tauri 关闭请求的订阅并清空引用。
  unlistenClose?.()
  unlistenClose = null

  // 取消“书籍内容已更新”订阅。
  unlistenBookUpdated?.()
  unlistenBookUpdated = null

  // 卸载前最后一次保存阅读位置到 localStorage。
  saveCurrentLocation()
  // 并把最新进度同步进书库记录。
  if (savingId) setBookProgress(savingId, progress.value)

  // 关闭朗读面板并停止朗读，避免音频在窗口销毁后继续播放。
  closeTtsPanel()

  // 停止正文文档探测定时器并解除绑定。
  if (readerWatchTimer) {
    clearInterval(readerWatchTimer)
    readerWatchTimer = null
  }
  unbindReaderEvents()

  // 清除工具栏隐藏定时器，避免卸载后仍触发状态更新。
  if (hideTimer) clearTimeout(hideTimer)

  // 停止页码刷新定时器。
  if (pageTicker) {
    clearInterval(pageTicker)
    pageTicker = null
  }
  // 停止阅读位置保存定时器。
  if (saveTicker) {
    clearInterval(saveTicker)
    saveTicker = null
  }
  // 停止目录激活章节刷新定时器。
  if (tocTicker) {
    clearInterval(tocTicker)
    tocTicker = null
  }

  // 关闭书籍：释放阅读器资源（视图、渲染文档、相关监听等）。
  closeBook()
})
</script>

<!--
  顶层容器：
  - :class="{ dark: uiDark }" 根据明暗模式给根节点挂 dark 类，切换配色方案；
  - :style="themeVars" 注入主题生成的 CSS 变量（--ui-bg / --ui-fg 等），供所有子组件继承。
-->
<template>
  <div class="app" :class="{ dark: uiDark }" :style="themeVars">
    <div class="body">
      <!-- 左侧目录侧栏（组件）：受控于 showSidebar，点击条目冒泡 navigate 给 goToHref -->
      <ReaderSidebar v-if="readerReady" ref="sidebarEl" :open="showSidebar" :cover-url="bookInfo.coverUrl" :title="bookInfo.title" :author="bookInfo.author" :toc-entries="tocEntries" :active-toc-key="activeTocKey" :bookmarks="bookmarks" :bookmarked-toc-keys="bookmarkedTocKeysSet" :highlights="highlightMarks" :highlight-colors="HIGHLIGHT_COLORS" :tab="sidebarTab" @update:tab="sidebarTab = $event" @navigate="goToHref" @go-bookmark="onGoBookmark" @remove-bookmark="onRemoveBookmark" @go-highlight="onGoHighlight" @remove-highlight="onRemoveHighlight" @recolor-highlight="onRecolorHighlight" />

      <!-- 正文主区域：点击任意处触发 onReaderPointerDown，用于收起浮层/清除高亮 -->
      <div v-if="showSidebar" class="sidebar-scrim" @click="showSidebar = false" @pointerdown.stop></div>

      <main ref="viewerEl" class="viewer" :style="{ background: viewerBackground }" @pointerdown="onReaderPointerDown">
        <!-- 左上角常驻章节标题：工具栏出现时淡出（.hidden） -->
        <div class="topbar-corner" :class="{ hidden: toolbarVisible }" @mousedown="startDragging" @dblclick="onToolbarDoubleClick">
          <span v-if="bookmarkActive" class="bookmark-ribbon" title="当前位置已收藏" aria-label="当前位置已收藏"></span>
          <span class="corner-label">{{ chapterLabel || bookInfo.title || '简书' }}</span>
        </div>
        <!-- 顶部工具栏：进入显示、离开延迟隐藏；空白处可拖动窗口、双击最大化 -->
        <header ref="toolbarEl" class="toolbar" :class="{ visible: toolbarVisible }" @mouseenter="(showToolbar(), showFooter())" @mouseleave="(scheduleHideToolbar(), scheduleHideFooter())" @mousedown="startDragging" @dblclick="onToolbarDoubleClick">
          <!-- 左侧按钮组：目录 / 阅读样式 / 复制 CFI -->
          <div class="tb-left">
            <button class="tb" :class="{ active: showSidebar }" :disabled="!readerReady" :title="showSidebar ? '隐藏目录' : '显示目录'" :aria-label="showSidebar ? '隐藏目录' : '显示目录'" @click="showSidebar = !showSidebar">
              <ListTree :size="25" />
            </button>
            <button class="tb" :class="{ active: stylePanelOpen }" :disabled="!readerReady" :title="stylePanelOpen ? '收起阅读样式' : '阅读样式'" :aria-label="stylePanelOpen ? '收起阅读样式' : '阅读样式'" @click="toggleStylePanel">
              <Type :size="25" />
            </button>
            <button class="tb" :disabled="!readerReady" :title="bookmarkActive ? '移除当前位置书签' : '为当前位置添加书签'" :aria-label="bookmarkActive ? '移除当前位置书签' : '为当前位置添加书签'" @click="onToggleBookmark">
              <BookmarkIcon :size="25" />
            </button>
            <button class="tb" :disabled="!readerReady" title="复制所选内容的 CFI" aria-label="复制所选 CFI" @click="onCopyCfi">
              <Copy :size="25" />
            </button>
          </div>
          <!-- 中部：当前书名标题 -->
          <div class="tb-center">
            <span class="topbar-title" :class="{ visible: toolbarVisible }">
              {{ bookInfo.title || '简书' }}
            </span>
          </div>
          <!-- 右侧：窗口最小化/最大化/关闭控件（no-drag 表示不参与拖动） -->
          <div class="tb-right">
            <WindowControls class="no-drag" inline @close="onReadingClose" />
          </div>
        </header>
        <!-- 顶部隐形热区：鼠标移入即唤出工具栏与翻页栏 -->
        <div class="top-hot-zone" @mouseenter="(showToolbar(), showFooter())" />

        <!-- 占位提示：书籍未就绪且非加载中时显示；加载中时显示加载文案 -->
        <div v-if="!readerReady && !loading" class="placeholder">
          <img class="placeholder-logo" src="./assets/logo.png" alt="" />
          <h1>简书</h1>
          <p>{{ bookPath ? '正在准备书籍…' : '未指定要阅读的书籍' }}</p>
        </div>
        <div v-if="loading" class="placeholder"><p>正在加载书籍…</p></div>
        <!-- 书籍内容渲染宿主：openBook 会把阅读器挂载到这里 -->
        <div ref="host" class="view-host" />

        <!-- 页面指示器：翻页栏隐藏时显示当前页码 / 百分比 -->
        <div v-if="readerReady" class="page-indicator" :class="{ hidden: footerVisible }">{{ pageText || percentLabel || '0.0%' }}</div>

        <!-- 朗读位置提示条：音频暂停/离开后出现，可一键回到朗读位置；朗读进行中不显示关闭按钮，避免丢失朗读位置 -->
        <transition name="tts-slide">
          <div v-if="ttsReminder && ttsReminderVisible && readerReady" class="tts-reminder">
            <span class="tts-reminder-text" :title="ttsReminderText">
              <span v-if="ttsReminderText" class="tts-reminder-snippet"> 「{{ ttsReminderText.slice(0, 10) }}{{ ttsReminderText.length > 10 ? '…' : '' }}」 </span>
              <span v-else>{{ ttsSpeaking ? '朗读中' : '已记住位置' }}</span>
            </span>
            <button class="tb tb-back" title="回到朗读位置" aria-label="回到朗读位置" @click="resumeSpeak">
              <RotateCcw :size="22" />
              <span class="tb-text">回到朗读位置</span>
            </button>
            <button v-if="!ttsSpeaking" class="tts-reminder-close" title="关闭提示" aria-label="关闭提示" @click="clearReminder">
              <X :size="16" />
            </button>
          </div>
        </transition>

        <!-- 底部翻页栏：章节/翻页按钮 + 页码与进度条 + 朗读按钮 -->
        <div v-if="readerReady" ref="footerEl" class="reader-footer" :class="{ visible: footerVisible }">
          <div class="footer-left">
            <button class="tb" title="上一章" aria-label="上一章" :disabled="!readerReady || !hasPrevSection()" @click="goToSection(-1)">
              <ChevronsLeft :size="32" />
            </button>
            <button class="tb" title="上一页" aria-label="上一页" :disabled="!readerReady" @click="turnPage(false)">
              <ChevronLeft :size="32" />
            </button>
          </div>
          <div class="footer-center">
            <span class="page-text">{{ pageText || percentLabel || '0.0%' }}</span>
            <input class="progress" type="range" min="0" max="1000" :value="Math.round(progress * 1000)" @input="onSeek" />
          </div>
          <div class="footer-right">
            <button class="tb" title="下一页" aria-label="下一页" :disabled="!readerReady" @click="turnPage(true)">
              <ChevronRight :size="32" />
            </button>
            <button class="tb" title="下一章" aria-label="下一章" :disabled="!readerReady || !hasNextSection()" @click="goToSection(1)">
              <ChevronsRight :size="32" />
            </button>
            <button class="tb" :class="{ active: ttsSpeaking }" :title="ttsSpeaking ? '暂停朗读' : '开始朗读'" :aria-label="ttsSpeaking ? '暂停朗读' : '开始朗读'" :disabled="!readerReady || pdfMode" @click="onTtsToggle">
              <Pause v-if="ttsSpeaking" :size="25" />
              <Headphones v-else :size="25" />
            </button>
            <span class="footer-sep" />
          </div>
        </div>

        <!-- 阅读样式面板（组件）：主题 / 排版两个页签，页签状态由父组件持有 -->
        <transition name="tts-slide">
          <ReaderStylePanel v-if="stylePanelOpen && readerReady" :style-tab="styleTab" @update:style-tab="styleTab = $event" />
        </transition>

        <!-- 朗读控制面板 + 悬浮球（组件）：受控模式，状态在父组件，操作通过事件回调 -->
        <TtsDock
          :reader-ready="readerReady"
          :panel-open="ttsPanelOpen"
          :voice-open="ttsVoiceOpen"
          :error-open="ttsErrorOpen"
          :rate-index="ttsRateIndex"
          :voice-label="ttsVoiceLabel"
          :voices="ttsVoicesList"
          :voice="ttsVoice"
          :speaking="ttsSpeaking"
          :playing="ttsPlaying"
          :error="ttsError"
          :current-text="ttsCurrentText"
          :progress="ttsProgress"
          :show-fab="readerReady && (ttsPanelOpen || ttsSpeaking)"
          @update:voice-open="ttsVoiceOpen = $event"
          @update:error-open="ttsErrorOpen = $event"
          @update:panel-open="ttsPanelOpen = $event"
          @rate-input="onRateInput"
          @voice-click="onVoicePick"
          @speak-from-block="speakFromBlock"
          @start="onTtsToggle"
          @pause="pauseSpeak"
          @stop="stopSpeak"
        />
      </main>

      <!-- 全局错误提示气泡 -->
      <div v-if="error" class="error-toast">{{ error }}</div>
      <div
        v-if="selectionPopup.visible"
        data-selection-popup
        class="sel-popup"
        :style="{ top: selectionPopup.top + 'px', left: selectionPopup.left + 'px' }"
        @mousedown.stop
      >
        <div v-if="!selectionPopup.editing" class="sel-row">
          <button class="sel-btn" title="复制" aria-label="复制" @click="onCopySelection">
            <Copy :size="20" />
          </button>
          <button class="sel-btn" title="高亮" aria-label="高亮" @click="beginHighlightSelection">
            <Highlighter :size="20" />
          </button>
        </div>
        <div v-else class="sel-row sel-picker">
          <button
            v-for="c in HIGHLIGHT_COLORS"
            :key="c"
            class="sel-color"
            :class="{ active: selectionPopup.color === c }"
            :style="{ background: c }"
            :title="'使用该颜色高亮'"
            @click="setHighlightColor(c)"
          >
            <Check v-if="selectionPopup.color === c" :size="16" />
          </button>
          <button class="sel-btn sel-confirm" title="确认高亮" aria-label="确认高亮" @click="onConfirmHighlight">
            <Check :size="20" />
          </button>
          <button class="sel-btn" title="取消" aria-label="取消" @click="cancelHighlightSelection">
            <X :size="20" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/*
  样式说明：
  - 所有颜色统一走 CSS 变量（--ui-bg / --ui-fg / --ui-panel 等），
    这些变量由 useReaderTheme 生成的 themeVars 挂到根节点后向下继承，
    因此主题切换无需修改这里的样式。
  - 注意：样式面板、朗读面板、目录侧栏各自的样式已随组件迁移到子组件的 scoped 样式中。
*/

/* 根容器：纵向 flex 布局，铺满窗口并裁掉溢出，承载主题背景与字体 */
.app {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  background: var(--ui-bg, #f2f1ed);
  color: var(--ui-fg, #222);
  font-family: 'Segoe UI', 'Microsoft YaHei', Inter, Arial, sans-serif;
  transition:
    background 0.2s ease,
    color 0.2s ease;
}
/* 暗色模式：告知浏览器使用暗色系统控件（滚动条、原生输入等） */
.app.dark {
  color-scheme: dark;
}
/* 左上角常驻章节标题：绝对定位浮在正文之上，工具栏出现时通过 .hidden 淡出 */
.topbar-corner {
  position: absolute;
  top: 10px;
  left: 12px;
  z-index: 780;
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: 44%;
  font-size: 13px;
  color: var(--ui-fg-muted, #6f6f6f);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  user-select: none;
  cursor: default;
  pointer-events: auto;
  transition:
    opacity 0.18s ease,
    color 0.2s ease;
}
.topbar-corner.hidden {
  opacity: 0;
  pointer-events: none;
}
.bookmark-ribbon {
  flex: 0 0 auto;
  display: inline-block;
  width: 18px;
  height: 26px;
  background: #e5484d;
  clip-path: polygon(0 0, 100% 0, 100% 100%, 50% 72%, 0 100%);
  filter: drop-shadow(0 2px 3px rgba(229, 72, 77, 0.5));
}
.corner-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.topbar-title {
  max-width: 100%;
  font-size: 14px;
  font-weight: 700;
  letter-spacing: 0.01em;
  color: var(--ui-fg-strong, #2b2b2b);
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  pointer-events: none;
}
/* 顶部隐形热区：覆盖窗口顶部一条细带，鼠标移入即唤出工具栏/翻页栏 */
.top-hot-zone {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 14px;
  z-index: 850;
}
/* 顶部工具栏：三列网格布局（左按钮 / 中标题 / 右窗口控件），默认隐藏，带 .visible 时滑入显示 */
.toolbar {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 905;
  display: grid;
  grid-template-columns: minmax(0, auto) minmax(0, 1fr) minmax(0, auto);
  align-items: center;
  gap: 12px;
  height: 52px;
  box-sizing: border-box;
  padding: 0 10px;
  background: transparent;
  border-bottom: none;
  pointer-events: none;
  user-select: none;
  opacity: 0;
  transform: translateY(-100%);
  transition:
    opacity 0.2s ease,
    transform 0.2s ease;
}
.toolbar.visible {
  opacity: 1;
  transform: translateY(0);
  pointer-events: none;
}
.toolbar.visible .tb-left,
.toolbar.visible .tb-center,
.toolbar.visible .tb-right {
  pointer-events: auto;
}
.tb-left {
  grid-column: 1;
  justify-self: start;
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
/* 中部标题区：不接收指针事件，避免挡住下方可拖动的空白区域 */
.tb-center {
  grid-column: 2;
  justify-self: stretch;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  pointer-events: none;
}
.tb-right {
  grid-column: 3;
  justify-self: end;
  display: flex;
  align-items: center;
}
/* 通用图标按钮：工具栏与翻页栏共用的方形/圆角按钮，.active 表示当前处于开启状态 */
.tb {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 34px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 10px;
  background: transparent;
  color: var(--ui-fg, #3a3a3a);
  font-weight: 700;
  cursor: pointer;
  transition:
    background 0.15s ease,
    color 0.15s ease;
}
.tb:hover:not(:disabled) {
  background: var(--ui-hover, #eceded);
}
.tb:disabled {
  opacity: 0.35;
  cursor: default;
}
.tb.active {
  background: var(--ui-active-bg, #e7effd);
  border-color: var(--ui-active-border, #c3d5f6);
  color: var(--ui-active-fg, #2f6feb);
}
.tb.active:hover:not(:disabled) {
  background: var(--ui-active-bg, #dce7fc);
}
.progress {
  flex: 1;
  min-width: 0;
  height: 30px;
  margin: 0;
  padding: 0;
  box-sizing: border-box;
  background: transparent;
  cursor: pointer;
  accent-color: var(--ui-fg-strong, #1a1a1a);
}
.btn {
  padding: 6px 12px;
  border: 1px solid #cfccc2;
  background: #faf9f6;
  border-radius: 6px;
  cursor: pointer;
  font-size: 13px;
  color: #333;
}
.btn:hover:not(:disabled) {
  background: #f0eee8;
}
.btn:disabled {
  opacity: 0.45;
  cursor: default;
}
.btn.primary {
  background: #2f6feb;
  border-color: #2f6feb;
  color: #fff;
}
.btn.primary:hover {
  background: #255dc9;
}
.btn.icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 6px;
  width: 30px;
  height: 30px;
  line-height: 1;
}
.btn.ghost {
  background: transparent;
}
.btn.ghost.active {
  background: #e8effd;
  border-color: #b7c9f2;
  color: #2f6feb;
}
/* 主体区域：占据根容器剩余高度，作为侧栏与正文的相对定位容器 */
.body {
  flex: 1;
  display: flex;
  position: relative;
  min-height: 0;
}
/* 侧栏打开时的下层遮罩：覆盖正文区域使其变灰，点击收起侧栏 */
.sidebar-scrim {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 288px;
  z-index: 910;
  background: rgba(0, 0, 0, 0.3);
  cursor: pointer;
  animation: scrim-fade-in 0.2s ease both;
}
@keyframes scrim-fade-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
/* 正文区域：侧栏右侧的阅读主区，背景来自主题的 viewerBackground */
.viewer {
  flex: 1;
  position: relative;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--ui-bg, #fbfaf6);
  transition: background 0.2s ease;
}
/* 书籍渲染宿主：阅读器内容实际挂载的地方，背景由渲染层自行控制（--hreader-page-bg） */
.view-host {
  flex: 1;
  position: relative;
  min-height: 0;
  padding-top: 0;
  box-sizing: border-box;
  background: var(--hreader-page-bg, transparent);
  transition: background 0.15s ease;
}
/* 占位层：未就绪 / 加载中时铺满正文区域的提示界面（默认不拦截点击，按钮除外） */
.placeholder {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: var(--ui-fg-muted, #555);
  z-index: 1;
  pointer-events: none;
}
.placeholder button {
  pointer-events: auto;
}
.placeholder-logo {
  width: 88px;
  height: 88px;
  border-radius: 20px;
  object-fit: cover;
  opacity: 0.9;
}
.placeholder h1 {
  margin: 0;
  font-size: 26px;
  color: var(--ui-fg-strong, #333);
}
/* 底部翻页栏：三列网格（左翻页 / 中进度 / 右翻页），默认下滑隐藏，.visible 时上滑显示 */
.reader-footer {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 5px;
  z-index: 905;
  display: grid;
  grid-template-columns: minmax(0, auto) minmax(0, 1fr) minmax(0, auto);
  align-items: center;
  gap: 12px;
  height: 42px;
  box-sizing: border-box;
  padding: 0 15px;
  background: transparent;
  border-top: none;
  pointer-events: none;
  opacity: 0;
  transform: translateY(100%);
  transition:
    opacity 0.2s ease,
    transform 0.2s ease;
}
.reader-footer.visible {
  transform: translateY(0);
  opacity: 1;
  pointer-events: none;
}
.reader-footer.visible .footer-left,
.reader-footer.visible .footer-center,
.reader-footer.visible .footer-right {
  pointer-events: auto;
}
.footer-left {
  grid-column: 1;
  justify-self: start;
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.footer-center {
  grid-column: 2;
  justify-self: stretch;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.footer-right {
  grid-column: 3;
  justify-self: end;
  display: flex;
  align-items: center;
  gap: 10px;
}
/* 页面指示器：右下角常驻的页码/百分比，翻页栏出现时（.hidden）淡出 */
.page-indicator {
  position: absolute;
  right: 50px;
  bottom: 12px;
  z-index: 20;
  font-size: 11px;
  color: var(--ui-fg-muted, #6f6f6f);
  letter-spacing: 0.01em;
  font-variant-numeric: tabular-nums;
  user-select: none;
  pointer-events: none;
  opacity: 1;
  transition:
    opacity 0.2s ease,
    color 0.2s ease;
}
.page-indicator.hidden {
  opacity: 0;
}
/* 翻页栏中间的页码文本，等宽数字避免翻页时抖动 */
.page-text {
  flex: 0 0 auto;
  min-width: 64px;
  padding: 0 4px;
  font-size: 15px;
  font-weight: 700;
  color: var(--ui-fg, #3a3a3a);
  text-align: center;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
/* 全局错误提示气泡：固定在窗口底部居中的红色浮层 */
.error-toast {
  position: fixed;
  left: 50%;
  bottom: 64px;
  transform: translateX(-50%);
  max-width: 80%;
  padding: 8px 14px;
  border-radius: 8px;
  background: rgba(192, 57, 43, 0.95);
  color: #fff;
  font-size: 12px;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.18);
  z-index: 1000;
}
/* CFI 复制结果的提示文本样式（tip） */
.tip {
  color: #2f6feb;
  font-size: 12px;
  word-break: break-all;
}
/* 翻页栏右侧按钮组前的竖向分隔线 */
.footer-sep {
  width: 1px;
  height: 22px;
  background: var(--ui-sep, #e2e0d8);
  margin: 0 4px;
}
/* 朗读位置提示条：暂停/离开后浮在正文上方，提示可一键返回朗读位置 */
.tts-reminder {
  position: absolute;
  top: 54px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 865;
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: min(420px, calc(100% - 32px));
  box-sizing: border-box;
  padding: 5px 6px 5px 12px;
  border: 1px solid var(--ui-border, #cfe0d0);
  border-radius: 999px;
  background: var(--ui-panel, rgba(237, 246, 238, 0.96));
  backdrop-filter: blur(8px);
  box-shadow: 0 4px 14px var(--ui-shadow, rgba(0, 0, 0, 0.1));
}
.tts-reminder-text {
  flex: 0 1 auto;
  min-width: 0;
  font-size: 12px;
  color: var(--ui-fg, #3a6b46);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tts-reminder-snippet {
  color: var(--ui-fg-muted, #5a7a62);
}
.tb-back {
  width: auto;
  gap: 4px;
  padding: 0 8px;
  border-color: var(--ui-border, #bfd8c1);
  background: var(--ui-input-bg, #fff);
  color: var(--ui-active-fg, #2f7a3f);
  font-weight: 700;
  white-space: nowrap;
}
.tb-back:hover:not(:disabled) {
  background: var(--ui-hover, #e2f1e3);
}
/* 提示条右侧的关闭按钮：圆形小图标，点击后清除朗读位置提醒 */
.tts-reminder-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 50%;
  background: transparent;
  color: var(--ui-fg-muted, #5a7a62);
  cursor: pointer;
  flex: 0 0 auto;
}
.tts-reminder-close:hover {
  background: var(--ui-hover, #e2f1e3);
  color: var(--ui-active-fg, #2f7a3f);
}
.tb-text {
  font-size: 14px;
  font-weight: 700;
  line-height: 1;
}
/*
  通用滑入/滑出过渡（tts-slide）：
  - 用于朗读位置提示条、阅读样式面板、朗读面板的显隐动画；
  - 提示条额外叠加横向居中的位移动画（translateX(-50%)），
    这是因为子组件（样式面板/朗读面板）的过渡类由其根节点 scope 继承，
    而提示条本身就在父组件内，需要单独处理其居中偏移。
*/
.tts-slide-enter-active,
.tts-slide-leave-active {
  transition:
    opacity 0.18s ease,
    transform 0.18s ease;
}
.tts-slide-enter-from,
.tts-slide-leave-to {
  opacity: 0;
}
.tts-slide-enter-from.tts-reminder,
.tts-slide-leave-to.tts-reminder {
  transform: translateX(-50%) translateY(-6px);
}
.sel-popup {
  position: fixed;
  z-index: 9999;
  transform: translate(-50%, -100%);
  margin-top: -10px;
  display: flex;
  flex-direction: column;
}

.sel-row {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px;
  background: var(--ui-menu-bg, #333);
  border-radius: 12px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.28);
}

.sel-picker {
  gap: 6px;
}

.sel-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  border: none;
  border-radius: 9px;
  background: transparent;
  color: #f2f2f2;
  cursor: pointer;
  transition: background 0.15s ease;
}

.sel-btn:hover {
  background: rgba(255, 255, 255, 0.14);
}

.sel-btn.sel-confirm {
  background: rgba(127, 209, 163, 0.22);
}

.sel-btn.sel-confirm:hover {
  background: rgba(127, 209, 163, 0.36);
}

.sel-color {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border: 2px solid transparent;
  border-radius: 50%;
  cursor: pointer;
  color: #1a1a1a;
  transition: transform 0.12s ease, border-color 0.12s ease;
}

.sel-color:hover {
  transform: scale(1.08);
}

.sel-color.active {
  border-color: #fff;
  transform: scale(1.12);
}
</style>
