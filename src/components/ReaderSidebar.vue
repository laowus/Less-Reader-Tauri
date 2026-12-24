<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { TocEntry } from '../core/useReader'

const props = defineProps<{
  open: boolean
  coverUrl: string
  title: string
  author: string
  tocEntries: TocEntry[]
  activeTocKey: number
}>()

const emit = defineEmits<{
  (e: 'navigate', href: string): void
}>()

const asideRef = ref<HTMLElement | null>(null)
const collapsed = ref<Set<number>>(new Set())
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
    <div class="sb-tools">
      <span class="sb-tools-label">目录</span>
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
          <span class="sb-toggle-all-text">{{ isAllCollapsed ? '展开全部' : '折叠全部' }}</span>
        </button>
        <span class="sb-tools-count">{{ tocEntries.length }} 章</span>
      </span>
    </div>
    <nav v-if="tocEntries.length" class="toc" aria-label="目录">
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
        </li>
      </ul>
    </nav>
    <p v-else class="toc-empty">本书没有目录信息</p>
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
</style>