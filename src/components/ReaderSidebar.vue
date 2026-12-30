<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Bookmark as BookmarkIcon, BookmarkX, Highlighter, ListTree, Palette, Trash2 } from 'lucide-vue-next'
import type { TocEntry, Bookmark, HighlightMark } from '../core/useReader'

const props = defineProps<{
  open: boolean
  coverUrl: string
  title: string
  author: string
  tocEntries: TocEntry[]
  activeTocKey: number
  bookmarks: Bookmark[]
  bookmarkedTocKeys: Set<number>
  highlights: HighlightMark[]
  highlightColors: readonly string[]
  tab: 'toc' | 'bookmark' | 'highlight'
}>()

const emit = defineEmits<{
  (e: 'navigate', href: string): void
  (e: 'go-bookmark', bookmark: Bookmark): void
  (e: 'remove-bookmark', id: string): void
  (e: 'go-highlight', mark: HighlightMark): void
  (e: 'remove-highlight', id: string): void
  (e: 'recolor-highlight', id: string, color: string): void
  (e: 'update:tab', tab: 'toc' | 'bookmark' | 'highlight'): void
}>()

const asideRef = ref<HTMLElement | null>(null)
const collapsed = ref<Set<number>>(new Set())
let autoClose = false
const parentMap = computed(() => {
  const map = new Map<number, number>()
  for (const e of props.tocEntries) map.set(e.key, e.parentKey)
  return map
})
const isVisible = (entry: TocEntry): boolean => {
  let p = entry.parentKey
  while (p >= 0) {
    if (collapsed.value.has(p)) return false
    p = parentMap.value.get(p) ?? -1
  }
  return true
}
const toggleCollapse = (key: number) => {
  const next = new Set(collapsed.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  collapsed.value = next
}
const isCollapsed = (key: number) => collapsed.value.has(key)
const collapsibleKeys = computed(() => props.tocEntries.filter((e) => e.hasChildren).map((e) => e.key))
const isAllCollapsed = computed(() => {
  const keys = collapsibleKeys.value
  if (!keys.length) return false
  return keys.every((k) => collapsed.value.has(k))
})
const expandAll = () => {
  if (!collapsed.value.size) return
  collapsed.value = new Set()
}
const collapseAll = () => {
  const keys = collapsibleKeys.value
  if (!keys.length) return
  collapsed.value = new Set(keys)
}
const toggleAll = () => {
  if (isAllCollapsed.value) expandAll()
  else collapseAll()
}

watch(
  () => props.activeTocKey,
  (activeKey) => {
    if (activeKey < 0) return
    autoClose = false
    const chain: number[] = []
    let p = parentMap.value.get(activeKey) ?? -1
    while (p >= 0) {
      chain.push(p)
      p = parentMap.value.get(p) ?? -1
    }
    if (!chain.length) return
    const next = new Set(collapsed.value)
    let changed = false
    for (const k of chain) {
      if (next.has(k)) { next.delete(k); changed = true }
    }
    if (changed) collapsed.value = next
  },
)
watch(
  () => props.open,
  (open) => {
    if (!open) {
      const prev = new Set(collapsed.value)
      collapsed.value = new Set()
      if (autoClose) {
        collapsed.value = prev
        autoClose = false
      }
    } else {
      autoClose = false
    }
  },
)
const sectionLabelOf = (bookmark: Bookmark): string =>
  bookmark.loc.sectionLabel || (bookmark.loc.page ? `第 ${bookmark.loc.page} 页` : '书签')

const snippetOf = (bookmark: Bookmark): string =>
  bookmark.snippet && bookmark.snippet.trim() ? bookmark.snippet.trim() : '（此处无文字内容）'

const timeOf = (ts: number): string => {
  const d = new Date(ts)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`
}

const onBookmarkGo = (b: Bookmark) => emit('go-bookmark', b)
const onBookmarkRemove = (e: Event, b: Bookmark) => {
  e.stopPropagation()
  emit('remove-bookmark', b.id)
}
const onHighlightGo = (m: HighlightMark) => emit('go-highlight', m)
const onHighlightRemove = (e: Event, m: HighlightMark) => {
  e.stopPropagation()
  emit('remove-highlight', m.id)
}
const onHighlightRecolor = (e: Event, m: HighlightMark, color: string) => {
  e.stopPropagation()
  emit('recolor-highlight', m.id, color)
}
const openPaletteFor = ref<string | null>(null)
const togglePalette = (e: Event, id: string) => {
  e.stopPropagation()
  openPaletteFor.value = openPaletteFor.value === id ? null : id
}

defineExpose({ el: asideRef })
</script>

<template>
  <aside ref="asideRef" class="sidebar" :class="{ open }">
    <header class="sb-head">
      <div v-if="coverUrl" class="sb-cover">
        <img :src="coverUrl" alt="cover" />
      </div>
      <div class="sb-meta">
        <h2 class="sb-title">{{ title || '简书' }}</h2>
        <p class="sb-author">{{ author }}</p>
      </div>
    </header>
    <div class="sb-seg" role="tablist">
      <button
        type="button"
        role="tab"
        class="sb-seg-btn"
        :class="{ active: tab === 'toc' }"
        :aria-selected="tab === 'toc'"
        title="目录"
        aria-label="目录"
        @click="emit('update:tab', 'toc')"
      >
        <ListTree :size="17" />
      </button>
      <button
        type="button"
        role="tab"
        class="sb-seg-btn"
        :class="{ active: tab === 'highlight' }"
        :aria-selected="tab === 'highlight'"
        title="笔记"
        aria-label="笔记"
        @click="emit('update:tab', 'highlight')"
      >
        <Highlighter :size="17" />
        <span v-if="highlights.length" class="sb-seg-badge">{{ highlights.length }}</span>
      </button>
      <button
        type="button"
        role="tab"
        class="sb-seg-btn"
        :class="{ active: tab === 'bookmark' }"
        :aria-selected="tab === 'bookmark'"
        title="书签"
        aria-label="书签"
        @click="emit('update:tab', 'bookmark')"
      >
        <BookmarkIcon :size="17" />
        <span v-if="bookmarks.length" class="sb-seg-badge">{{ bookmarks.length }}</span>
      </button>
    </div>
    <div class="sb-tools" v-if="tab === 'toc'">
      <span class="sb-tools-label">章节目录</span>
      <span class="sb-tools-meta">
        <button
          type="button"
          class="sb-toggle-all"
          :disabled="!collapsibleKeys.length"
          :title="isAllCollapsed ? '展开全部' : '折叠全部'"
          @click="toggleAll"
        >
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
            <path :d="isAllCollapsed ? 'M8 5l-4 7 4 7M16 5l4 7-4 7' : 'M5 5l4 7-4 7M19 5l-4 7 4 7'" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
          </svg>
          <span class="sb-toggle-all-text">{{ isAllCollapsed ? '展开' : '折叠' }}</span>
        </button>
        <span class="sb-tools-count">{{ tocEntries.length }} 章</span>
      </span>
    </div>
    <div class="sb-tools" v-else-if="tab === 'bookmark'">
      <span class="sb-tools-label">书签</span>
      <span class="sb-tools-count">{{ bookmarks.length }} 条</span>
    </div>
    <div class="sb-tools" v-else>
      <span class="sb-tools-label">笔记</span>
      <span class="sb-tools-count">{{ highlights.length }} 条</span>
    </div>
    <nav v-if="tab === 'toc' && tocEntries.length" class="toc" aria-label="目录">
      <ul>
        <li
          v-for="entry in tocEntries"
          v-show="isVisible(entry)"
          :key="entry.key"
          class="toc-item"
          :class="{ active: entry.key === activeTocKey }"
          :style="{ '--depth': entry.depth }"
          @click="entry.href && emit('navigate', entry.href)"
        >
          <button
            v-if="entry.hasChildren"
            type="button"
            class="toc-arrow"
            :class="{ expanded: !isCollapsed(entry.key) }"
            :aria-expanded="!isCollapsed(entry.key)"
            @click.stop="toggleCollapse(entry.key)"
          >
            <svg viewBox="0 0 8 10" width="8" height="10" aria-hidden="true">
              <path d="M1 1 L7 5 L1 9 Z" fill="currentColor" />
            </svg>
          </button>
          <span v-else class="toc-arrow-placeholder" />
          <span class="toc-label">{{ entry.label }}</span>
          <BookmarkIcon
            v-if="bookmarkedTocKeys.has(entry.key)"
            class="toc-bm-mark"
            :size="13"
          />
        </li>
      </ul>
    </nav>
    <p v-else-if="tab === 'toc'" class="toc-empty">本书没有目录信息</p>
    <div v-if="tab === 'bookmark'" class="list-panel" aria-label="书签列表">
      <ul v-if="bookmarks.length">
        <li
          v-for="mark in bookmarks"
          :key="mark.id"
          class="list-item"
          @click="onBookmarkGo(mark)"
        >
          <div class="li-row">
            <span class="li-label">{{ sectionLabelOf(mark) }}</span>
            <button
              type="button"
              class="li-remove"
              title="删除书签"
              aria-label="删除书签"
              @click="onBookmarkRemove($event, mark)"
            >
              <Trash2 :size="14" />
            </button>
          </div>
          <p class="li-snippet">{{ snippetOf(mark) }}</p>
          <span class="li-time">{{ timeOf(mark.createdAt) }}</span>
        </li>
      </ul>
      <div v-else class="list-empty">
        <BookmarkX :size="34" />
        <p>还没有书签</p>
        <span>翻到想标记的位置，点击工具栏的书签按钮即可添加。</span>
      </div>
    </div>
    <div v-if="tab === 'highlight'" class="list-panel" aria-label="笔记列表">
      <ul v-if="highlights.length">
        <li
          v-for="mark in highlights"
          :key="mark.id"
          class="list-item hl-item"
          @click="onHighlightGo(mark)"
        >
          <div class="li-row">
            <span class="li-label">
              <Highlighter :size="13" class="li-icon" />
              {{ mark.text || '笔记片段' }}
            </span>
            <span class="li-actions">
              <button
                type="button"
                class="li-remove"
                title="修改颜色"
                aria-label="修改颜色"
                @click="togglePalette($event, mark.id)"
              >
                <Palette :size="14" />
              </button>
              <button
                type="button"
                class="li-remove"
                title="删除笔记"
                aria-label="删除笔记"
                @click="onHighlightRemove($event, mark)"
              >
                <Trash2 :size="14" />
              </button>
            </span>
          </div>
          <p class="li-snippet hl-snippet">
            <span class="hl-swatch" :style="{ background: mark.color }" />
            {{ mark.text || '（无文字）' }}
          </p>
          <div v-if="openPaletteFor === mark.id" class="hl-palette" @click.stop>
            <button
              v-for="c in highlightColors"
              :key="c"
              type="button"
              class="hl-dot"
              :class="{ active: c === mark.color }"
              :style="{ background: c }"
              :title="`切换为 ${c}`"
              @click="onHighlightRecolor($event, mark, c)"
            />
          </div>
          <span class="li-time">{{ timeOf(mark.createdAt) }}</span>
        </li>
      </ul>
      <div v-else class="list-empty">
        <Highlighter :size="34" />
        <p>还没有笔记</p>
        <span>选中正文，点击弹出菜单中的高亮按钮即可记笔记。</span>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.sidebar {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: 890;
  width: 288px;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--ui-panel, #fff);
  border-right: 1px solid var(--ui-border, #eceae2);
  box-shadow: 6px 0 24px rgba(60, 52, 36, 0.14);
  overflow: hidden;
  box-sizing: border-box;
  transform: translateX(-100%);
  opacity: 0;
  pointer-events: none;
  transition:
    transform 0.26s cubic-bezier(0.22, 0.61, 0.36, 1),
    opacity 0.2s ease,
    background 0.2s ease;
}
.sidebar.open {
  transform: translateX(0);
  opacity: 1;
  pointer-events: auto;
}
.sb-seg {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 10px 16px 4px;
}
.sb-seg-btn {
  position: relative;
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 34px;
  padding: 0;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--ui-fg-muted, #8f897b);
  cursor: pointer;
  transition: background 0.18s ease, color 0.18s ease, box-shadow 0.18s ease;
}
.sb-seg-btn:hover {
  background: var(--ui-hover, rgba(0, 0, 0, 0.05));
  color: var(--ui-fg, #4b4740);
}
.sb-seg-btn.active {
  background: var(--ui-active-bg, rgba(0, 0, 0, 0.08));
  color: var(--ui-fg-strong, #22201c);
  box-shadow: inset 0 0 0 1px var(--ui-active-border, rgba(0, 0, 0, 0.06));
}
.sb-seg-btn.active::after {
  content: '';
  position: absolute;
  left: 50%;
  bottom: -4px;
  width: 16px;
  height: 2px;
  border-radius: 1px;
  background: var(--ui-accent, #a8792f);
  transform: translateX(-50%);
  opacity: 0.85;
}
.sb-seg-badge {
  position: absolute;
  top: 2px;
  right: 8px;
  min-width: 14px;
  height: 14px;
  padding: 0 4px;
  box-sizing: border-box;
  border-radius: 7px;
  background: var(--ui-accent, #a8792f);
  color: #fff;
  font-size: 9.5px;
  font-weight: 600;
  line-height: 14px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.sb-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 52px 16px 14px;
  border-bottom: 1px solid var(--ui-border, #f2f0e9);
}
.sb-cover {
  flex: 0 0 44px;
  width: 44px;
  height: 60px;
  border-radius: 6px;
  overflow: hidden;
  background: #f0ede5;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
}
.sb-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.sb-meta {
  min-width: 0;
}
.sb-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--ui-fg-strong, #22201c);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.sb-author {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--ui-fg-muted, #8c8779);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sb-tools {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 18px 6px;
}
.sb-tools-label {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.18em;
  color: var(--ui-fg-muted, #a09a8b);
}
.sb-tools-count {
  font-size: 11px;
  color: var(--ui-fg-muted, #b3ad9e);
}
.sb-tools-meta {
  display: inline-flex;
  align-items: center;
  gap: 10px;
}
.sb-toggle-all {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border: 1px solid var(--ui-border, rgba(0,0,0,0.1));
  border-radius: 5px;
  background: transparent;
  color: var(--ui-fg-muted, #a09a8b);
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
  transition: color 0.15s ease, border-color 0.15s ease, background 0.15s ease;
  white-space: nowrap;
}
.sb-toggle-all:hover:not(:disabled) {
  color: var(--ui-fg-strong, #2b2823);
  border-color: var(--ui-border-strong, rgba(0,0,0,0.22));
}
.sb-toggle-all:disabled {
  opacity: 0.45;
  cursor: default;
}
.sb-toggle-all-text {
  font-size: 11px;
}
.toc {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 4px 10px 20px;
  scrollbar-width: thin;
}
.toc::-webkit-scrollbar {
  width: 6px;
}
.toc::-webkit-scrollbar-thumb {
  background: #e3e0d6;
  border-radius: 3px;
}
.toc ul {
  list-style: none;
  margin: 0;
  padding: 0;
}
.toc-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 12px 7px 10px;
  margin-left: calc(var(--depth, 0) * 18px);
  font-size: 13.5px;
  line-height: 1.5;
  border-radius: 4px;
  cursor: pointer;
  color: var(--ui-fg, #5b564b);
  transition: color 0.15s ease;
  user-select: none;
}
.toc-arrow {
  flex: 0 0 8px;
  width: 8px;
  height: 10px;
  padding: 0;
  margin: 0;
  border: 0;
  background: transparent;
  color: var(--ui-fg-muted, #9a9484);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: transform 0.18s ease, color 0.15s ease;
  transform: rotate(0deg);
}
.toc-arrow.expanded {
  transform: rotate(90deg);
}
.toc-arrow:hover {
  color: var(--ui-fg-strong, #2b2823);
}
.toc-arrow-placeholder {
  flex: 0 0 8px;
  width: 8px;
  height: 10px;
}
.toc-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.toc-item:hover {
  color: var(--ui-fg-strong, #1f1c16);
}
.toc-item:hover .toc-label {
  text-decoration: underline;
  text-underline-offset: 3px;
}
.toc-item.active {
  color: var(--ui-active-fg, #8a5a12);
  font-weight: 600;
}
.toc-item.active .toc-arrow {
  color: var(--ui-active-fg, #8a5a12);
}
.toc-empty {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0;
  padding: 18px;
  font-size: 12px;
  color: var(--ui-fg-muted, #a8a294);
}
.list-panel {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 4px 10px 20px;
  scrollbar-width: thin;
}
.list-panel::-webkit-scrollbar {
  width: 6px;
}
.list-panel::-webkit-scrollbar-thumb {
  background: var(--ui-border, #e3e0d6);
  border-radius: 3px;
}
.list-panel ul {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.list-item {
  position: relative;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--ui-hover, rgba(0, 0, 0, 0.045));
  border: 1px solid transparent;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}
.list-item:hover {
  background: var(--ui-active-bg, rgba(0, 0, 0, 0.08));
  border-color: var(--ui-active-border, rgba(0, 0, 0, 0.12));
}
.li-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.li-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ui-fg-strong, #2b2823);
}
.li-icon {
  flex: 0 0 auto;
  color: var(--ui-fg-muted, #a39d8d);
}
.li-actions {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.li-remove {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--ui-fg-muted, #a39d8d);
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s ease, color 0.15s ease, background 0.15s ease;
}
.list-item:hover .li-remove,
.hl-palette .li-remove {
  opacity: 1;
}
.li-remove:hover {
  color: #d4574a;
  background: rgba(212, 87, 74, 0.12);
}
.li-snippet {
  margin: 5px 0 0;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--ui-fg, #5b564b);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.hl-snippet {
  position: relative;
  padding: 6px 8px 6px 10px;
  border-radius: 6px;
  background: var(--ui-hover, rgba(0, 0, 0, 0.04));
  -webkit-line-clamp: 4;
}
.hl-swatch {
  position: absolute;
  left: 0;
  top: 6px;
  bottom: 6px;
  width: 3px;
  border-radius: 2px;
  opacity: 0.9;
}
.li-time {
  display: inline-block;
  margin-top: 6px;
  font-size: 10.5px;
  color: var(--ui-fg-muted, #a8a294);
  font-variant-numeric: tabular-nums;
}
.hl-palette {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
  padding: 6px 8px;
  border-radius: 6px;
  background: var(--ui-active-bg, rgba(0, 0, 0, 0.05));
}
.hl-dot {
  width: 18px;
  height: 18px;
  padding: 0;
  border: 2px solid transparent;
  border-radius: 50%;
  cursor: pointer;
  transition: transform 0.15s ease, border-color 0.15s ease;
}
.hl-dot:hover {
  transform: scale(1.12);
}
.hl-dot.active {
  border-color: var(--ui-fg-strong, #2b2823);
}
.list-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 48px 24px;
  text-align: center;
  color: var(--ui-fg-muted, #a8a294);
}
.list-empty p {
  margin: 4px 0 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--ui-fg, #5b564b);
}
.list-empty span {
  font-size: 11.5px;
  line-height: 1.6;
}
</style>