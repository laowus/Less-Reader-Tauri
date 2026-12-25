<script setup lang="ts">
import { computed, ref } from "vue";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { BookOpen, FilePenLine, FolderOpen, HardDrive, Info, ImagePlus, Trash2, UploadCloud, X } from "lucide-vue-next";
import WindowControls from "./WindowControls.vue";
import { openBooksCacheDir } from "../core/bookCache";
import { addBooks, books, clearBookCover, dragState, removeBook, resetBookCache, setBookCover, setBookMeta, type BookItem } from "../core/useLibrary";

const emit = defineEmits<{
  (e: "open", path: string, id: string): void;
  (e: "edit", path: string, id: string, title: string): void;
  (e: "pick"): void;
}>();

const hoverDragging = ref(false);
const dragging = computed(() => hoverDragging.value || dragState.value.dragging);

const bookCount = computed(() => books.value.length);

const infoTarget = ref<BookItem | null>(null);
const infoTitle = ref("");
const infoAuthor = ref("");
const coverInputRef = ref<HTMLInputElement | null>(null);

function openInfo(e: Event, book: BookItem) {
  e.stopPropagation();
  infoTarget.value = book;
  infoTitle.value = book.title ?? "";
  infoAuthor.value = book.author ?? "";
}

function closeInfo() {
  infoTarget.value = null;
}

function saveInfo() {
  const book = infoTarget.value;
  if (!book) return;
  setBookMeta(book.id, { title: infoTitle.value, author: infoAuthor.value });
  closeInfo();
}

function pickCover() {
  coverInputRef.value?.click();
}

async function onCoverFile(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  const book = infoTarget.value;
  input.value = "";
  if (!file || !book) return;
  const dataUrl = await readFileAsDataUrl(file);
  if (dataUrl) setBookCover(book.id, dataUrl);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => resolve("");
    reader.readAsDataURL(file);
  });
}

function resetCover() {
  const book = infoTarget.value;
  if (book) clearBookCover(book.id);
}

const restoring = ref(false);

async function restoreOriginal() {
  const book = infoTarget.value;
  if (!book || restoring.value) return;
  if (!window.confirm("确定要用原文件重新生成书籍副本吗？已编辑的内容将丢失（原文件不受影响）。")) return;
  restoring.value = true;
  try {
    await resetBookCache(book.id);
  } finally {
    restoring.value = false;
  }
}

function onDragEnter(e: DragEvent) {
  e.preventDefault();
  hoverDragging.value = true;
}

function onDragOver(e: DragEvent) {
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
}

function onDragLeave(e: DragEvent) {
  e.preventDefault();
  hoverDragging.value = false;
}

function onDrop(e: DragEvent) {
  e.preventDefault();
  hoverDragging.value = false;
}

function onOpen(book: BookItem) {
  emit("open", book.path, book.id);
}

function onEdit(e: Event, book: BookItem) {
  e.stopPropagation();
  emit("edit", book.path, book.id, book.title || book.name);
}

async function exitApp() {
  try {
    await getCurrentWindow().hide();
  } catch (e) {
    console.warn("[window] hide failed", e);
  }
}

function onRemove(e: MouseEvent, book: BookItem) {
  e.stopPropagation();
  removeBook(book.id);
}

const cacheOpening = ref(false);
const cacheError = ref("");

async function onOpenCache() {
  if (cacheOpening.value) return;
  cacheOpening.value = true;
  cacheError.value = "";
  try {
    const result = await openBooksCacheDir();
    if (!result.ok) cacheError.value = result.error || "打开缓存目录失败";
  } finally {
    cacheOpening.value = false;
  }
  if (cacheError.value) setTimeout(() => (cacheError.value = ""), 4000);
}

function formatDate(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatTag(format: string): string {
  return format ? format.toUpperCase() : "BOOK";
}

function percentOf(progress: number | undefined): string {
  const p = Math.round((progress ?? 0) * 100);
  return `${p}%`;
}

defineExpose({ addBooks });
</script>

<template>
  <div
    class="library"
    :class="{ dragging }"
    @dragenter="onDragEnter"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
  >
    <header class="lib-header" data-tauri-drag-region>
      <div class="lib-brand" data-tauri-drag-region>
        <img class="lib-logo" src="../assets/logo.png" alt="" />
        <span>简书</span>
      </div>
      <span class="lib-count" data-tauri-drag-region>
        共 {{ bookCount }} 本
      </span>
      <div class="lib-actions">
        <button class="lib-btn" title="从文件选择添加" @click="emit('pick')">
          <FolderOpen :size="15" />
          <span>添加书籍</span>
        </button>
        <button
          class="lib-btn"
          title="打开书籍缓存目录（书籍副本所在文件夹）"
          :disabled="cacheOpening"
          @click="onOpenCache"
        >
          <HardDrive :size="15" />
          <span>{{ cacheOpening ? "打开中…" : "打开缓存" }}</span>
        </button>
      </div>
      <div v-if="cacheError" class="cache-error">{{ cacheError }}</div>
      <WindowControls class="no-drag" inline @close="exitApp" />
    </header>

    <div v-if="!bookCount" class="lib-empty">
      <div class="empty-icon">
        <UploadCloud :size="48" />
      </div>
      <h2>拖入你的电子书</h2>
      <p>把 EPUB、MOBI 或 TXT 文件拖到这里，或点击下方按钮选择文件</p>
      <button class="lib-btn primary" @click="emit('pick')">选择文件</button>
      <p class="empty-tip">支持 EPUB / MOBI / AZW / AZW3 / FB2 / FBZ / CBZ / TXT / HTML</p>
    </div>

    <div v-else class="lib-grid">
      <article
        v-for="book in books"
        :key="book.id"
        class="book-card"
        :title="book.path"
        @click="onOpen(book)"
      >
        <div class="book-spine">
          <img v-if="book.cover" class="book-cover" :src="book.cover" :alt="book.name" />
          <template v-else>
            <BookOpen :size="30" class="book-glyph" />
          </template>
          <span class="book-format">{{ formatTag(book.format) }}</span>
        </div>
        <div class="book-meta">
          <span class="book-name">{{ book.title || book.name }}</span>
          <div class="book-sub">
            <span v-if="book.author" class="book-author">{{ book.author }}</span>
            <button
              class="book-edit"
              title="编辑书籍信息"
              aria-label="编辑书籍信息"
              @click="openInfo($event, book)"
            >
              <Info :size="12" />
              <span>信息</span>
            </button>
            <button
              class="book-edit"
              title="编辑并导出"
              aria-label="编辑并导出"
              @click="onEdit($event, book)"
            >
              <FilePenLine :size="12" />
              <span>编辑</span>
            </button>
          </div>
          <div class="book-progress" v-if="book.progress !== undefined">
            <span class="book-progress-text">{{ percentOf(book.progress) }}</span>
          </div>
          <span v-else class="book-date">{{ formatDate(book.addedAt) }}</span>
        </div>
        <button
          class="book-remove"
          title="从书架移除"
          aria-label="从书架移除"
          @click="onRemove($event, book)"
        >
          <Trash2 :size="14" />
        </button>
      </article>
    </div>

    <div v-if="infoTarget" class="info-mask" @click.self="closeInfo">
      <div class="info-card" @click.stop>
        <header class="info-head">
          <span class="info-title">书籍信息</span>
          <button class="info-close" title="关闭" aria-label="关闭" @click="closeInfo">
            <X :size="16" />
          </button>
        </header>
        <div class="info-body">
          <div class="info-cover">
            <div class="cover-preview">
              <img v-if="infoTarget.cover" :src="infoTarget.cover" :alt="infoTarget.name" />
              <BookOpen v-else :size="32" class="cover-ph" />
            </div>
            <div class="cover-actions">
              <button class="info-btn" @click="pickCover">
                <ImagePlus :size="13" />
                <span>更换封面</span>
              </button>
              <button v-if="infoTarget.cover" class="info-btn ghost" @click="resetCover">
                <span>恢复默认</span>
              </button>
            </div>
            <input
              ref="coverInputRef"
              type="file"
              accept="image/*"
              class="cover-input"
              @change="onCoverFile"
            />
          </div>
          <div class="info-fields">
            <label class="info-field">
              <span>书名</span>
              <input v-model="infoTitle" placeholder="留空则显示文件名" />
            </label>
            <label class="info-field">
              <span>作者</span>
              <input v-model="infoAuthor" placeholder="可留空" />
            </label>
            <div class="info-field readonly">
              <span>文件</span>
              <span class="info-file" :title="infoTarget.path">{{ infoTarget.name }}</span>
            </div>
            <div class="info-field readonly">
              <span>格式</span>
              <span>{{ formatTag(infoTarget.format) }}</span>
            </div>
            <div class="info-field readonly">
              <span>副本</span>
              <span class="info-file" :title="infoTarget.cachePath || ''">
                {{ infoTarget.cachePath ? "已生成（编辑只改副本）" : "生成中 / 读取原文件" }}
              </span>
            </div>
          </div>
        </div>
        <footer class="info-foot">
          <button
            class="info-btn ghost"
            :disabled="restoring || !infoTarget.cachePath"
            @click="restoreOriginal"
          >
            <span>{{ restoring ? "还原中…" : "还原原文件" }}</span>
          </button>
          <button class="info-btn ghost" @click="closeInfo">取消</button>
          <button class="info-btn primary" @click="saveInfo">保存</button>
        </footer>
      </div>
    </div>

    <div v-if="dragging" class="drop-mask">
      <div class="drop-panel">
        <UploadCloud :size="40" />
        <span>松开以添加到书架</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.library {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: linear-gradient(160deg, #f8f7f3 0%, #eef1f6 100%);
  color: #222;
  font-family: "Segoe UI", "Microsoft YaHei", Inter, Arial, sans-serif;
}
.lib-header {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 12px;
  height: 52px;
  box-sizing: border-box;
  padding: 0 12px;
  background: rgba(255, 255, 255, 0.72);
  border-bottom: 1px solid rgba(0, 0, 0, 0.06);
  backdrop-filter: blur(12px);
  user-select: none;
}
.lib-brand {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
  font-weight: 600;
  color: #2f6feb;
}
.lib-logo {
  width: 22px;
  height: 22px;
  border-radius: 5px;
  object-fit: cover;
}
.lib-count {
  font-size: 12px;
  color: #8a8a8a;
}
.lib-actions {
  margin-left: auto;
  display: flex;
  align-items: center;
  margin-right: 96px;
}
.lib-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 12px;
  border: 1px solid #cfccc2;
  border-radius: 8px;
  background: #faf9f6;
  color: #333;
  font-size: 12.5px;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}
.lib-btn:hover {
  background: #f0eee8;
}
.lib-btn:disabled {
  opacity: 0.55;
  cursor: default;
}
.lib-btn:disabled:hover {
  background: #faf9f6;
}
.cache-error {
  position: absolute;
  top: 44px;
  right: 104px;
  max-width: 280px;
  padding: 4px 10px;
  border-radius: 6px;
  background: rgba(200, 60, 60, 0.12);
  color: #a33;
  font-size: 11.5px;
  z-index: 30;
}
.lib-btn.primary {
  border-color: #2f6feb;
  background: #2f6feb;
  color: #fff;
}
.lib-btn.primary:hover {
  background: #255dc9;
}
.lib-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: #555;
  padding: 24px;
  text-align: center;
}
.empty-icon {
  width: 92px;
  height: 92px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #8fb0ea;
  border: 2px dashed #c3d5f6;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.6);
}
.lib-empty h2 {
  margin: 4px 0 0;
  font-size: 22px;
  color: #333;
}
.lib-empty p {
  margin: 0;
  font-size: 13px;
  color: #777;
}
.empty-tip {
  margin-top: 8px !important;
  font-size: 11.5px !important;
  color: #9a9a9a !important;
}
.lib-grid {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(134px, 1fr));
  gap: 14px;
  padding: 18px;
  box-sizing: border-box;
  align-content: start;
}
.book-card {
  position: relative;
  display: flex;
  flex-direction: column;
  border-radius: 10px;
  background: #fff;
  box-shadow: 0 2px 8px rgba(30, 40, 70, 0.08);
  cursor: pointer;
  overflow: hidden;
  transition: transform 0.16s ease, box-shadow 0.16s ease;
}
.book-card:hover {
  transform: translateY(-2px);
  box-shadow: 0 6px 18px rgba(30, 40, 70, 0.16);
}
.book-spine {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 106px;
  background: linear-gradient(140deg, #dfe9fb 0%, #c9d9f4 100%);
  color: #45629a;
  overflow: hidden;
}
.book-spine:has(.book-cover) {
  background: #f4f4f2;
}
.book-cover {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}
.book-glyph {
  opacity: 0.55;
}
.book-format {
  position: absolute;
  top: 8px;
  left: 8px;
  padding: 2px 6px;
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: #2f6feb;
  background: rgba(255, 255, 255, 0.9);
  border-radius: 4px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
}
.book-meta {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 8px 10px 10px;
}
.book-name {
  font-size: 11.5px;
  font-weight: 500;
  color: #2b2b2b;
  line-height: 1.3;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-all;
}
.book-author {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 9.5px;
  color: #8a8f98;
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.book-date {
  font-size: 9.5px;
  color: #9a9a9a;
}
.book-progress {
  display: flex;
  align-items: center;
}
.book-progress-text {
  font-size: 9.5px;
  color: #6c7a90;
  font-variant-numeric: tabular-nums;
}
.book-remove {
  position: absolute;
  top: 6px;
  right: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: none;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.8);
  color: #b25a5a;
  cursor: pointer;
  opacity: 0;
  transform: translateY(-2px);
  transition: opacity 0.15s ease, background 0.15s ease;
}
.book-card:hover .book-remove {
  opacity: 1;
}
.book-remove:hover {
  background: #fde8e8;
}
.book-edit {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: 0 0 auto;
  height: 18px;
  padding: 0 6px;
  border: 1px solid rgba(47, 111, 235, 0.25);
  border-radius: 9px;
  background: rgba(47, 111, 235, 0.08);
  color: #2f6feb;
  font-size: 9.5px;
  line-height: 1;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s ease, background 0.15s ease;
}
.book-card:hover .book-edit,
.book-edit:focus-visible {
  opacity: 1;
}
.book-edit:hover {
  background: #e6eefb;
}
.book-sub {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 6px;
  min-height: 18px;
}
.drop-mask {
  position: absolute;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(47, 111, 235, 0.14);
  backdrop-filter: blur(1px);
  pointer-events: none;
}
.info-mask {
  position: absolute;
  inset: 0;
  z-index: 80;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(20, 28, 45, 0.34);
  backdrop-filter: blur(2px);
  animation: info-fade 0.15s ease;
}
@keyframes info-fade {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
.info-card {
  width: min(420px, 88vw);
  max-height: 86%;
  display: flex;
  flex-direction: column;
  border-radius: 14px;
  overflow: hidden;
  background: #fff;
  box-shadow: 0 20px 52px rgba(20, 30, 55, 0.28);
}
.info-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px;
  border-bottom: 1px solid rgba(0, 0, 0, 0.07);
}
.info-title {
  font-size: 14px;
  font-weight: 600;
  color: #2b2b2b;
}
.info-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: #777;
  cursor: pointer;
}
.info-close:hover {
  background: #f1f3f7;
  color: #333;
}
.info-body {
  flex: 1;
  min-height: 0;
  display: flex;
  gap: 16px;
  padding: 14px;
  overflow-y: auto;
}
.info-cover {
  flex: 0 0 auto;
  width: 128px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.cover-preview {
  width: 128px;
  height: 168px;
  border-radius: 8px;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #f2f3f6;
  border: 1px solid rgba(0, 0, 0, 0.06);
}
.cover-preview img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.cover-ph {
  color: #9aa4b5;
}
.cover-actions {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.cover-input {
  display: none;
}
.info-fields {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.info-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: #666;
}
.info-field input {
  height: 30px;
  padding: 0 9px;
  border: 1px solid #d6d2c8;
  border-radius: 7px;
  background: #fff;
  font-size: 13px;
  color: #2b2b2b;
  outline: none;
}
.info-field input:focus {
  border-color: #2f6feb;
}
.info-field.readonly {
  flex-direction: row;
  align-items: center;
  gap: 8px;
}
.info-file {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 12.5px;
  color: #3a3a3a;
}
.info-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 10px 14px;
  border-top: 1px solid rgba(0, 0, 0, 0.07);
  background: #fafbfc;
}
.info-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 28px;
  padding: 0 12px;
  border: 1px solid rgba(47, 111, 235, 0.24);
  border-radius: 7px;
  background: rgba(47, 111, 235, 0.08);
  color: #2f6feb;
  font-size: 12px;
  cursor: pointer;
}
.info-btn:hover {
  background: #e6eefb;
}
.info-btn.ghost {
  border-color: rgba(0, 0, 0, 0.12);
  background: #fff;
  color: #666;
}
.info-btn.ghost:hover {
  background: #f2f4f7;
}
.info-btn.primary {
  border-color: #2f6feb;
  background: #2f6feb;
  color: #fff;
}
.info-btn.primary:hover {
  background: #2a63d4;
}
.drop-panel {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 34px 52px;
  border: 2px dashed #2f6feb;
  border-radius: 18px;
  background: rgba(255, 255, 255, 0.94);
  color: #2f6feb;
  font-size: 15px;
  font-weight: 500;
  box-shadow: 0 12px 34px rgba(47, 111, 235, 0.2);
}
</style>