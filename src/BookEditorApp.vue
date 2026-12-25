<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { FilePenLine } from 'lucide-vue-next'
import WindowControls from './components/WindowControls.vue'
import BookEditPanel from './components/BookEditPanel.vue'
import { destroyCurrentWindow, editorBookParams } from './core/windows'

const params = editorBookParams()
const bookPath = params?.path ?? ''
const bookId = params?.id ?? ''
const bookTitle = ref(params?.title ?? '')

const editorWindow = getCurrentWindow()

function closeWindow() {
  void destroyCurrentWindow()
}

function toggleMaximize() {
  editorWindow
    .toggleMaximize()
    .catch((e) => console.warn('[window] toggleMaximize failed', e))
}

async function startDragging(e: MouseEvent) {
  if (e.button !== 0) return
  const target = e.target as HTMLElement | null
  if (target?.closest('button, input, a, .no-drag')) return
  e.preventDefault()
  try {
    await editorWindow.startDragging()
  } catch (err) {
    console.warn('[window] startDragging failed', err)
  }
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') closeWindow()
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="editor-app">
    <header class="editor-bar" @mousedown="startDragging" @dblclick="toggleMaximize">
      <div class="editor-brand">
        <FilePenLine :size="18" />
        <span>编辑并导出</span>
      </div>
      <div class="editor-title">{{ bookTitle }}</div>
      <WindowControls class="no-drag" inline />
    </header>
    <main class="editor-main">
      <BookEditPanel :book-path="bookPath" :book-title="bookTitle" :book-id="bookId" embedded @close="closeWindow" />
    </main>
  </div>
</template>

<style scoped>
.editor-app {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  background: #f2f1ed;
  color: #222;
  font-family: 'Segoe UI', 'Microsoft YaHei', sans-serif;
}
.editor-bar {
  position: relative;
  z-index: 20;
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 0 0 auto;
  height: 44px;
  padding: 0 10px 0 16px;
  background: #fff;
  border-bottom: 1px solid rgba(0, 0, 0, 0.08);
  user-select: none;
  cursor: default;
}
.editor-brand {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13.5px;
  font-weight: 600;
  color: #2f6feb;
}
.editor-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 13px;
  color: #666;
}
.editor-main {
  position: relative;
  flex: 1;
  min-height: 0;
}
.editor-main :deep(.edit-overlay) {
  position: absolute;
  inset: 0;
  padding: 0;
  background: transparent;
}
.editor-main :deep(.edit-panel) {
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: none;
  border-radius: 0;
  box-shadow: none;
}
</style>