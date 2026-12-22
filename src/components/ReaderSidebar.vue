<script setup lang="ts">
import { ref } from 'vue'
import type { TocEntry } from '../core/useReader'

defineProps<{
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
      <span class="sb-tools-count">{{ tocEntries.length }} 章</span>
    </div>
    <nav v-if="tocEntries.length" class="toc" aria-label="目录">
      <ul>
        <li v-for="entry in tocEntries" :key="entry.key" class="toc-item" :class="[`d${entry.depth > 3 ? 3 : entry.depth}`, { active: entry.key === activeTocKey }]" :style="{ '--depth': entry.depth }" @click="entry.href && emit('navigate', entry.href)">
          <span class="toc-dot" />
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
  align-items: baseline;
  gap: 7px;
  padding: 8px 10px;
  margin-left: calc(var(--depth, 0) * 14px);
  font-size: 13px;
  line-height: 1.45;
  border-radius: 7px;
  cursor: pointer;
  color: var(--ui-fg, #514c43);
  transition:
    background 0.15s ease,
    color 0.15s ease;
}
.toc-dot {
  flex: 0 0 4px;
  width: 4px;
  height: 4px;
  margin-top: 2px;
  border-radius: 50%;
  background: var(--ui-fg-muted, #d8d4c8);
  opacity: 0.6;
}
.toc-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.toc-item.d0 {
  font-weight: 600;
  color: var(--ui-fg-strong, #2b2823);
}
.toc-item.d0 .toc-dot {
  background: var(--ui-fg-muted, #c9c4b4);
}
.toc-item:hover {
  background: var(--ui-hover, #f6f4ec);
}
.toc-item.active {
  background: var(--ui-active-bg, #f1efe6);
  color: var(--ui-active-fg, #7a5a1e);
  font-weight: 600;
}
.toc-item.active .toc-dot {
  background: var(--ui-active-fg, #c79a3b);
  box-shadow: 0 0 0 2px rgba(199, 154, 59, 0.16);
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