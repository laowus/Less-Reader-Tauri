<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { BookOpen, Code2, Download, ExternalLink, FilePenLine, FolderOpen, Github, HeartHandshake, Info, ImagePlus, RefreshCw, RotateCcw, Settings, Trash2, UploadCloud, X } from "lucide-vue-next";
import { openUrl } from "@tauri-apps/plugin-opener";
import WindowControls from "./WindowControls.vue";
import wechatQr from "../assets/weichat.jpg";
import alipayQr from "../assets/alipay.jpg";
import {
  currentBooksCacheDir,
  defaultBooksCacheDir,
  moveBooksCacheToDefault,
  openBooksCacheDir,
  setBooksCacheDir,
  type CacheDirRelocateResult,
} from "../core/bookCache";
import { addBooks, books, clearBookCover, dragState, removeBook, resetBookCache, setBookCover, setBookMeta, type BookItem } from "../core/useLibrary";
import { cacheKeyOf, existingBookCache } from "../core/bookCache";
import { existingDerivedEpub, isTxtSource } from "../core/derivedEpub";
import { activeImports, importBusy, importOverallPercent, importTasks, importingCount, stageLabel } from "../core/importState";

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
  void resolveEffectivePath(book);
}

const effectivePath = ref("");

async function resolveEffectivePath(book: BookItem) {
  effectivePath.value = "";
  let resolved = book.cachePath ?? "";
  if (!resolved) {
    resolved = (await existingBookCache(cacheKeyOf(book.path, book.id))) ?? "";
  }
  if (!resolved && isTxtSource(book.path)) {
    resolved = (await existingDerivedEpub(book.path)) ?? "";
  }
  if (!resolved && !isTxtSource(book.path)) resolved = book.path;
  if (infoTarget.value?.id === book.id) effectivePath.value = resolved;
}

async function openDir(path: string) {
  if (!path) return;
  try {
    await invoke("reveal_in_explorer", { path });
  } catch (err) {
    console.error(err);
  }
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
  if (isImporting(book.id)) return;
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


function formatTag(format: string): string {
  return format ? format.toUpperCase() : "BOOK";
}

function extOf(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? "";
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(i + 1).toUpperCase() : "";
}

function effectiveFormat(book: BookItem): string {
  if (effectivePath.value) {
    const ext = extOf(effectivePath.value);
    if (ext) return ext;
  }
  if (isTxtSource(book.path)) return "EPUB";
  return formatTag(book.format);
}
function stripExt(name: string): string {
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(0, i) : name;
}

const coverPalette = [
  ["#2f4f6f", "#3d6a8f"],
  ["#1f6f5c", "#2e8b74"],
  ["#6b4a2f", "#8a6240"],
  ["#4a3f6b", "#63568a"],
  ["#7a3b3b", "#9c4f4f"],
  ["#2e5f5a", "#3f7d76"],
  ["#5a4a3a", "#7a654f"],
  ["#33475b", "#47617a"],
] as const;

function coverTone(book: BookItem): Record<string, string> {
  if (book.cover) return {};
  let h = 0;
  const key = book.id || book.path || book.name;
  for (let i = 0; i < key.length; i += 1) {
    h = (h * 31 + key.charCodeAt(i)) % 9973;
  }
  const [from, to] = coverPalette[h % coverPalette.length];
  return { background: `linear-gradient(160deg, ${from} 0%, ${to} 100%)` };
}

function onCoverError(e: Event) {
  const el = e.target as HTMLImageElement;
  if (el.dataset.fallback) {
    el.remove();
    return;
  }
  el.dataset.fallback = "1";
  el.classList.add("is-placeholder");
  el.src =
    "data:image/svg+xml;charset=utf-8," +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="160" viewBox="0 0 120 160">' +
        '<rect width="120" height="160" fill="#e9eef7"/>' +
        '<path d="M40 58h34a3 3 0 0 1 3 3v44a3 3 0 0 1-3 3H40a3 3 0 0 1-3-3V61a3 3 0 0 1 3-3z" fill="none" stroke="#9aa4b5" stroke-width="2.5"/>' +
        '<path d="M60 58v43" fill="none" stroke="#9aa4b5" stroke-width="2.5"/>' +
        "</svg>",
    );
}

type SettingKey = "general" | "about" | "donate" | "update";

const appVersion = ref("0.1.0");

const settingMenus: { key: SettingKey; label: string; icon: typeof Settings }[] = [
  { key: "general", label: "设置", icon: Settings },
  { key: "about", label: "软件介绍", icon: Info },
  { key: "donate", label: "捐赠支持", icon: HeartHandshake },
  { key: "update", label: "更新", icon: RefreshCw },
];

const settingsOpen = ref(false);
const settingsTab = ref<SettingKey>("general");
const settingCacheOpening = ref(false);
const settingCacheError = ref("");
const settingCacheInfo = ref("");
const cacheDirPath = ref("");
const cacheDirDefault = ref("");
const cacheDirPicking = ref(false);
const cacheDirMoving = ref(false);

const cacheDirIsCustom = computed(
  () => !!cacheDirPath.value && !!cacheDirDefault.value && !samePath(cacheDirPath.value, cacheDirDefault.value)
);

function samePath(a: string, b: string): boolean {
  return a.replace(/[\\/]+$/, "").toLowerCase() === b.replace(/[\\/]+$/, "").toLowerCase();
}

async function loadCacheDir() {
  const [current, fallback] = await Promise.all([currentBooksCacheDir(), defaultBooksCacheDir()]);
  cacheDirPath.value = current;
  cacheDirDefault.value = fallback;
}

function describeRelocate(result: CacheDirRelocateResult): string {
  const parts = [`已迁移 ${result.moved} 个文件`];
  if (result.skipped) parts.push(`跳过 ${result.skipped} 个同名文件`);
  if (result.failed) parts.push(`${result.failed} 个迁移失败`);
  return parts.join("，");
}

function openSettings() {
  if (settingsOpen.value) return;
  settingsTab.value = "general";
  settingCacheError.value = "";
  settingCacheInfo.value = "";
  void loadCacheDir();
  settingsOpen.value = true;
}

function closeSettings() {
  settingsOpen.value = false;
}

async function onSettingsOpenCache() {
  if (settingCacheOpening.value) return;
  settingCacheOpening.value = true;
  settingCacheError.value = "";
  try {
    const result = await openBooksCacheDir();
    if (!result.ok) settingCacheError.value = result.error || "打开缓存目录失败";
  } finally {
    settingCacheOpening.value = false;
  }
}

async function onChangeCacheDir() {
  if (cacheDirPicking.value || cacheDirMoving.value) return;
  cacheDirPicking.value = true;
  settingCacheError.value = "";
  settingCacheInfo.value = "";
  try {
    const picked = await open({
      directory: true,
      multiple: false,
      title: "选择书籍缓存文件夹",
      defaultPath: cacheDirPath.value || undefined,
    });
    const target = typeof picked === "string" ? picked : Array.isArray(picked) ? picked[0] : null;
    if (!target) return;
    if (samePath(target, cacheDirPath.value)) {
      settingCacheInfo.value = "所选目录与当前缓存目录相同，无需迁移";
      return;
    }
    cacheDirMoving.value = true;
    const result = await setBooksCacheDir(target);
    settingCacheInfo.value = describeRelocate(result);
    await loadCacheDir();
  } catch (e) {
    settingCacheError.value = String(e ?? "") || "修改缓存目录失败";
  } finally {
    cacheDirPicking.value = false;
    cacheDirMoving.value = false;
  }
}

async function onRestoreCacheDir() {
  if (cacheDirMoving.value) return;
  cacheDirMoving.value = true;
  settingCacheError.value = "";
  settingCacheInfo.value = "";
  try {
    const result = await moveBooksCacheToDefault();
    settingCacheInfo.value = describeRelocate(result);
    await loadCacheDir();
  } catch (e) {
    settingCacheError.value = String(e ?? "") || "恢复默认目录失败";
  } finally {
    cacheDirMoving.value = false;
  }
}

const repo = {
  github: "https://github.com/laowus/Less-Reader-Tauri",
  gitee: "https://gitee.com/laowus/Less-Reader-Tauri",
};

const donateMethods = [
  {
    key: "wechat",
    name: "微信支付",
    hint: "打开微信扫一扫",
    image: wechatQr,
  },
  {
    key: "alipay",
    name: "支付宝支付",
    hint: "打开支付宝扫一扫",
    image: alipayQr,
  },
];

const donatePreview = ref<{ name: string; image: string } | null>(null);

function previewDonate(item: { name: string; image: string }) {
  donatePreview.value = { name: item.name, image: item.image };
}

function closeDonatePreview() {
  donatePreview.value = null;
}

async function openRepo(url: string) {
  try {
    await openUrl(url);
  } catch {
    window.open(url, "_blank");
  }
}

const LATEST_JSON =
  "https://raw.githubusercontent.com/laowus/Less-Reader-Tauri/main/latest.json";
const RELEASE_PAGE = "https://github.com/laowus/Less-Reader-Tauri/releases/latest";

interface ReleaseInfo {
  version: string;
  notes: string;
  url: string;
  mirrors?: string[];
  force: boolean;
}

type UpdateStatus = "idle" | "checking" | "latest" | "available" | "error";
type UpdateDownloadState = "idle" | "downloading" | "done" | "failed";

const updateStatus = ref<UpdateStatus>("idle");
const updateError = ref("");
const release = ref<ReleaseInfo | null>(null);
const downloadState = ref<UpdateDownloadState>("idle");
const downloadPercent = ref(0);
const downloadError = ref("");
const downloadedPath = ref("");
let unlistenProgress: UnlistenFn | null = null;

function normalizeVersion(input: string): string {
  return input.trim().replace(/^v/i, "").split(/[+\s]/)[0];
}

function parseVersion(input: string): number[] {
  return normalizeVersion(input)
    .split(".")
    .map((p) => parseInt(p, 10) || 0);
}

function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

async function checkUpdate() {
  if (updateStatus.value === "checking") return;
  updateStatus.value = "checking";
  updateError.value = "";
  resetDownload();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    let resp: Response;
    try {
      resp = await fetch(`${LATEST_JSON}?t=${Date.now()}`, {
        signal: controller.signal,
        cache: "no-store",
      });
    } finally {
      clearTimeout(timer);
    }
    if (!resp.ok) throw new Error(`无法获取版本信息（HTTP ${resp.status}）`);
    const data = await resp.json();
    const version = normalizeVersion(String(data.version ?? ""));
    if (!version) throw new Error("未能解析版本号");
    const info: ReleaseInfo = {
      version,
      notes: String(data.notes ?? ""),
      url: String(data.url ?? RELEASE_PAGE),
      force: !!data.force,
    };
    release.value = info;
    updateStatus.value = compareVersions(version, appVersion.value) > 0 ? "available" : "latest";
  } catch (e) {
    updateStatus.value = "error";
    const err = e as { name?: string; message?: string };
    if (err?.name === "AbortError") {
      updateError.value = "检查更新超时，请稍后重试";
    } else {
      updateError.value = err?.message || "检查更新失败，请稍后重试";
    }
  }
}

function resetDownload() {
  downloadState.value = "idle";
  downloadPercent.value = 0;
  downloadError.value = "";
  downloadedPath.value = "";
}

function installerFileName(): string {
  const url = release.value?.url ?? "";
  const raw = url.split("/").pop()?.split("?")[0] ?? "";
  const lower = raw.toLowerCase();
  if (lower.endsWith(".exe") || lower.endsWith(".msi")) return raw;
  return `update-${release.value?.version ?? "latest"}.exe`;
}

async function launchInstaller(path: string): Promise<boolean> {
  try {
    await invoke("launch_installer", { path });
    return true;
  } catch (e) {
    downloadState.value = "failed";
    downloadError.value = `安装包已下载，但启动安装程序失败：${String(e)}`;
    return false;
  }
}

async function downloadUpdate() {
  if (!release.value) return;
  if (downloadState.value === "downloading") return;
  if (downloadState.value === "done" && downloadedPath.value) {
    await launchInstaller(downloadedPath.value);
    return;
  }
  const primary = release.value.url || RELEASE_PAGE;
  const urls = [primary, ...(release.value.mirrors ?? [])].filter(Boolean);
  if (!urls.length) return;
  downloadState.value = "downloading";
  downloadPercent.value = 0;
  downloadError.value = "";
  try {
    const path = await invoke<string>("download_update", {
      urls,
      filename: installerFileName(),
    });
    downloadedPath.value = path;
    downloadPercent.value = 100;
    downloadState.value = "done";
    await launchInstaller(path);
  } catch (e) {
    downloadState.value = "failed";
    downloadError.value = String(e);
  }
}

async function openDownloadPage() {
  await openRepo(release.value?.url || RELEASE_PAGE);
}

onUnmounted(() => {
  if (unlistenProgress) unlistenProgress();
});

onMounted(async () => {
  try {
    appVersion.value = await getVersion();
  } catch {
    // 非 Tauri 环境下保持默认值
  }
  try {
    unlistenProgress = await listen<{ received: number; total: number }>(
      "hreader:update-progress",
      (event) => {
        if (downloadState.value !== "downloading") return;
        const { received, total } = event.payload;
        if (total > 0) {
          downloadPercent.value = Math.min(100, Math.round((received / total) * 100));
        }
      },
    );
  } catch {
    // 忽略事件监听失败
  }
});

function percentOf(progress: number | undefined): string {
  const p = Math.round((progress ?? 0) * 100);
  return `${p}%`;
}

function importTaskOf(id: string) {
  return importTasks.value.find((t) => t.id === id);
}

function isImporting(id: string): boolean {
  const task = importTaskOf(id);
  return !!task && task.stage !== "done" && task.stage !== "failed";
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
        <button
          class="lib-btn"
          title="从文件选择添加"
          :disabled="importBusy"
          @click="emit('pick')"
        >
          <FolderOpen :size="15" />
          <span>{{ importBusy ? "导入中…" : "添加书籍" }}</span>
        </button>
        <button
          class="lib-btn icon-btn"
          title="设置"
          aria-label="设置"
          @click="openSettings"
        >
          <Settings :size="15" />
        </button>
      </div>
      <WindowControls class="no-drag" inline @close="exitApp" />
    </header>

    <div v-if="!bookCount" class="lib-empty">
      <div class="empty-icon">
        <UploadCloud :size="48" />
      </div>
      <h2>拖入你的电子书</h2>
      <p>把 EPUB、MOBI 或 TXT 文件拖到这里，或点击下方按钮选择文件</p>
      <button class="lib-btn primary" :disabled="importBusy" @click="emit('pick')">
        {{ importBusy ? "导入中…" : "选择文件" }}
      </button>
      <p class="empty-tip">支持 EPUB / MOBI / AZW / AZW3 / FB2 / FBZ / CBZ / TXT / HTML</p>
    </div>
    <div v-else class="lib-grid">
      <article
        v-for="book in books"
        :key="book.id"
        class="book-card"
        :class="{ importing: isImporting(book.id) }"
        :title="book.cachePath || book.path"
        @click="onOpen(book)"
      >
        <div class="book-spine" :style="coverTone(book)">
          <img
            v-if="book.cover"
            class="book-cover"
            :src="book.cover"
            :alt="book.name"
            @error="onCoverError"
          />
          <div v-else class="cover-fallback">
            <span class="cover-format">{{ formatTag(book.format) }}</span>
            <span class="cover-title">{{ book.title || stripExt(book.name) }}</span>
            <span class="cover-author">{{ book.author || "未知作者" }}</span>
          </div>
        </div>
        <div class="book-meta">
          <div class="book-title-row">
            <span class="book-name">{{ book.title || stripExt(book.name) }}</span>
            <span class="book-format">{{ formatTag(book.format) }}</span>
          </div>
          <div class="book-sub">
            <span class="book-author">{{ book.author || "未知作者" }}</span>
            <div class="book-actions">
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
          </div>
          <div class="book-progress import" v-if="importTaskOf(book.id)">
            <div class="book-progress-bar">
              <div
                class="book-progress-fill import"
                :class="{ failed: importTaskOf(book.id)?.stage === 'failed' }"
                :style="{ width: percentOf((importTaskOf(book.id)?.percent ?? 0) / 100) }"
              ></div>
            </div>
            <span class="book-progress-text">
              {{
                importTaskOf(book.id)?.stage === "failed"
                  ? "导入失败"
                  : importTaskOf(book.id)?.stage === "done"
                    ? "已完成"
                    : stageLabel(importTaskOf(book.id)!.stage)
              }}
            </span>
          </div>
          <div class="book-progress" v-else-if="book.progress !== undefined">
            <div class="book-progress-bar">
              <div class="book-progress-fill" :style="{ width: percentOf(book.progress) }"></div>
            </div>
            <span class="book-progress-text">{{ percentOf(book.progress) }}</span>
          </div>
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
              <img
                v-if="infoTarget.cover"
                :src="infoTarget.cover"
                :alt="infoTarget.name"
                @error="onCoverError"
              />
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
              <span class="info-label">原文件</span>
              <span class="info-file" :title="infoTarget.path">{{ infoTarget.path }}</span>
              <button
                type="button"
                class="info-open"
                title="打开所在文件夹"
                @click="openDir(infoTarget.path)"
              >
                <FolderOpen :size="13" />
                <span>打开目录</span>
              </button>
            </div>
            <div class="info-field readonly">
              <span class="info-label">实际文件</span>
              <span class="info-file" :title="effectivePath || infoTarget.path">
                {{ effectivePath || (isTxtSource(infoTarget.path) ? "EPUB 副本生成中…" : "未知") }}
              </span>
              <button
                type="button"
                class="info-open"
                title="打开所在文件夹"
                :disabled="!effectivePath"
                @click="openDir(effectivePath || infoTarget.path)"
              >
                <FolderOpen :size="13" />
                <span>打开目录</span>
              </button>
            </div>
            <div class="info-field readonly">
              <span class="info-label">格式</span>
              <span>{{ effectiveFormat(infoTarget) }}</span>
            </div>
          </div>
        </div>
        <footer class="info-foot">
          <button
            class="info-btn ghost"
            :disabled="restoring || !effectivePath"
            @click="restoreOriginal"
          >
            <span>{{ restoring ? "还原中…" : "还原原文件" }}</span>
          </button>
          <button class="info-btn ghost" @click="closeInfo">取消</button>
          <button class="info-btn primary" @click="saveInfo">保存</button>
        </footer>
      </div>
    </div>

    <div v-if="importBusy" class="import-mask">
      <div class="import-card">
        <div class="import-head">
          <span class="import-title">正在导入 {{ importingCount }} 本书</span>
          <span class="import-percent">{{ importOverallPercent }}%</span>
        </div>
        <div class="import-track">
          <div class="import-fill" :style="{ width: importOverallPercent + '%' }"></div>
        </div>
        <ul class="import-list">
          <li v-for="task in activeImports" :key="task.id" class="import-item">
            <span class="import-name" :title="task.name">{{ task.name }}</span>
            <span class="import-stage">{{ stageLabel(task.stage) }}</span>
          </li>
        </ul>
        <p class="import-hint">正在处理大文件或转换 TXT，请稍候，不要重复点击导入</p>
      </div>
    </div>

    <div v-if="settingsOpen" class="settings-mask" @click.self="closeSettings">
      <div class="settings-card" @click.stop>
        <header class="settings-head">
          <span class="settings-title">设置</span>
          <button
            class="settings-close"
            title="关闭"
            aria-label="关闭"
            @click="closeSettings"
          >
            <X :size="16" />
          </button>
        </header>
        <div class="settings-body">
          <nav class="settings-menu" aria-label="设置菜单">
            <button
              v-for="item in settingMenus"
              :key="item.key"
              class="settings-menu-item"
              :class="{ active: settingsTab === item.key }"
              @click="settingsTab = item.key"
            >
              <component :is="item.icon" :size="15" />
              <span>{{ item.label }}</span>
            </button>
          </nav>
          <section class="settings-panel">
            <div class="panel-inner">
              <template v-if="settingsTab === 'general'">
                <header class="panel-head">
                  <h3 class="panel-title">缓存保存文件夹</h3>
                  <p class="panel-sub">管理书籍副本在本地磁盘上的存放位置</p>
                </header>

                <div class="panel-block">
                  <div class="block-text">
                    <span class="block-label">
                      书籍副本目录
                      <span v-if="cacheDirIsCustom" class="block-tag">自定义</span>
                    </span>
                    <span class="block-desc">
                      导入的书籍会在此目录生成一份副本，编辑只修改副本，原文件不受影响。
                    </span>
                    <span class="block-path" :title="cacheDirPath">
                      {{ cacheDirPath || "读取中…" }}
                    </span>
                  </div>
                  <div class="block-actions">
                    <button
                      class="settings-action ghost"
                      :disabled="settingCacheOpening || !cacheDirPath"
                      @click="onSettingsOpenCache"
                    >
                      <FolderOpen :size="14" />
                      <span>{{ settingCacheOpening ? "打开中…" : "打开文件夹" }}</span>
                    </button>
                  </div>
                </div>

                <div class="panel-block column">
                  <div class="block-text">
                    <span class="block-label">修改保存位置</span>
                    <span class="block-desc">
                      选择新的文件夹后，现有书籍副本会自动迁移到新位置，无需重新导入。
                    </span>
                  </div>
                  <div class="block-actions wide">
                    <button
                      class="settings-action ghost"
                      :disabled="cacheDirMoving || !cacheDirIsCustom"
                      @click="onRestoreCacheDir"
                    >
                      <RotateCcw :size="14" />
                      <span>恢复默认</span>
                    </button>
                    <button
                      class="settings-action"
                      :disabled="cacheDirPicking || cacheDirMoving"
                      @click="onChangeCacheDir"
                    >
                      <FolderOpen :size="14" />
                      <span>
                        {{
                          cacheDirMoving
                            ? "正在迁移…"
                            : cacheDirPicking
                              ? "选择中…"
                              : "更改文件夹"
                        }}
                      </span>
                    </button>
                  </div>
                </div>

                <div v-if="settingCacheInfo" class="panel-success">{{ settingCacheInfo }}</div>
                <div v-if="settingCacheError" class="panel-error">{{ settingCacheError }}</div>

                <div class="panel-note">
                  <Info :size="13" />
                  <span>迁移会移动副本文件，原书文件始终保留在原位置，不会被移动或删除。</span>
                </div>
              </template>

              <template v-else-if="settingsTab === 'about'">
                <header class="panel-head">
                  <h3 class="panel-title">软件介绍</h3>
                  <p class="panel-sub">轻量、纯粹的本地电子书阅读器</p>
                </header>

                <div class="about-hero">
                  <img class="about-logo" src="../assets/logo.png" alt="" />
                  <div class="about-name">
                    <span class="about-app">简书</span>
                    <span class="about-version">版本 {{ appVersion }}</span>
                  </div>
                </div>

                <p class="about-desc">
                  简书是一款基于 Tauri 的本地电子书阅读器，专注于轻量、纯粹的阅读体验。
                </p>

                <ul class="about-list">
                  <li>支持 EPUB / MOBI / AZW / AZW3 / FB2 / FBZ / CBZ / TXT / HTML / PDF</li>
                  <li>书架管理、封面与书籍信息自定义、编辑并导出副本</li>
                  <li>拖入文件即可加入书架，阅读进度自动记录</li>
                  <li>所有书籍与缓存均保存在本地，不上传、不联网</li>
                </ul>

                <div class="about-links">
                  <span class="about-links-label">开源仓库</span>
                  <div class="about-link-list">
                    <button class="about-link" @click="openRepo(repo.github)">
                      <Github :size="14" />
                      <span>GitHub</span>
                      <ExternalLink :size="11" />
                    </button>
                    <button class="about-link" @click="openRepo(repo.gitee)">
                      <Code2 :size="14" />
                      <span>Gitee</span>
                      <ExternalLink :size="11" />
                    </button>
                  </div>
                </div>
              </template>

              <template v-else-if="settingsTab === 'donate'">
                <header class="panel-head">
                  <h3 class="panel-title">捐赠支持</h3>
                  <p class="panel-sub">您的支持是我持续维护和改进这个项目的动力</p>
                </header>

                <p class="donate-desc">
                  如果您喜欢简书，可以考虑通过捐赠来支持这个项目。您的捐赠将帮助我维护和改进这个项目。点击二维码可查看大图。
                </p>

                <div class="donate-grid">
                  <div
                    v-for="item in donateMethods"
                    :key="item.key"
                    class="donate-card"
                  >
                    <button
                      class="donate-qr"
                      :title="item.hint"
                      @click="previewDonate(item)"
                    >
                      <img :src="item.image" :alt="item.name" />
                    </button>
                  </div>
                </div>

                <div class="panel-note">
                  <Info :size="13" />
                  <span>捐赠完全自愿，不影响软件的任何功能，感谢每一份心意。</span>
                </div>
              </template>

              <template v-else>
                <header class="panel-head">
                  <h3 class="panel-title">更新</h3>
                  <p class="panel-sub">检查是否有可用的新版本</p>
                </header>

                <div class="update-card">
                  <div class="update-icon">
                    <RefreshCw :size="22" />
                  </div>
                  <div class="update-body">
                    <span class="update-current">当前版本 v{{ appVersion }}</span>
                    <span class="update-state">
                      <template v-if="updateStatus === 'checking'">正在检查更新…</template>
                      <template v-else-if="updateStatus === 'available'">
                        发现新版本 v{{ release?.version }}
                      </template>
                      <template v-else-if="updateStatus === 'latest'">已是最新版本</template>
                      <template v-else-if="updateStatus === 'error'">{{ updateError }}</template>
                      <template v-else>点击右侧按钮检查更新</template>
                    </span>
                  </div>
                  <div class="update-actions">
                    <button
                      v-if="updateStatus === 'available'"
                      class="settings-action"
                      :disabled="downloadState === 'downloading'"
                      @click="downloadUpdate"
                    >
                      <Download :size="14" />
                      <span v-if="downloadState === 'idle'">下载安装</span>
                      <span v-else-if="downloadState === 'downloading'">下载中 {{ downloadPercent }}%</span>
                      <span v-else-if="downloadState === 'done'">打开安装包</span>
                      <span v-else>重试下载</span>
                    </button>
                    <button
                      class="settings-action"
                      :class="{ ghost: updateStatus === 'available' }"
                      :disabled="updateStatus === 'checking'"
                      @click="checkUpdate"
                    >
                      <RefreshCw :size="14" :class="{ 'update-spin': updateStatus === 'checking' }" />
                      <span>{{ updateStatus === 'available' ? '重新检查' : '检查更新' }}</span>
                    </button>
                  </div>
                </div>

                <div v-if="updateStatus === 'available' && downloadState === 'downloading'" class="update-progress"><div class="update-progress-bar" :style="{ width: downloadPercent + '%' }"></div></div>
                <div v-if="updateStatus === 'available' && downloadState === 'failed' && downloadError" class="update-download-error">{{ downloadError }}</div>
                <div v-if="updateStatus === 'available' && release" class="update-notes">
                  <span class="update-notes-title">新版本 v{{ release.version }}</span>
                  <pre v-if="release.notes" class="update-notes-body">{{ release.notes }}</pre>
                </div>

                <div class="panel-note">
                  <Info :size="13" />
                  <span v-if="updateStatus === 'available'">
                    点击「下载安装」将在后台下载最新安装包，下载完成后会自动弹出安装程序，按提示完成升级即可。若下载失败，可<button class="update-link" @click="openDownloadPage">改用浏览器下载</button>。
                  </span>
                  <span v-else>
                    更新信息来源于 GitHub Releases，如果检查失败，你也可以前往开源仓库手动查看。
                    <button class="update-link" @click="openRepo(RELEASE_PAGE)">前往 Releases</button>
                  </span>
                </div>
              </template>
            </div>
          </section>
        </div>
      </div>
    </div>

    <div v-if="donatePreview" class="donate-preview-mask settings-mask" @click.self="closeDonatePreview">
      <div class="donate-preview-card">
        <div class="donate-preview-head">
          <span>{{ donatePreview.name }}</span>
          <button class="settings-close" aria-label="关闭" @click="closeDonatePreview">
            <X :size="16" />
          </button>
        </div>
        <img class="donate-preview-img" :src="donatePreview.image" :alt="donatePreview.name" />
        <span class="donate-preview-hint">请使用对应 App 扫码</span>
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
  gap: 8px;
  margin-right: 96px;
}
.lib-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 13px;
  box-sizing: border-box;
  border: 1px solid rgba(0, 0, 0, 0.08);
  border-radius: 9px;
  background: #fff;
  color: #3a3d42;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease,
    color 0.15s ease;
}
.lib-btn svg {
  flex: 0 0 auto;
}
.lib-btn:hover {
  background: #f6f8fb;
  border-color: rgba(47, 111, 235, 0.28);
  color: #2f6feb;
}
.lib-btn:active {
  background: #edf2fa;
}
.lib-btn:focus-visible {
  outline: none;
  border-color: #2f6feb;
  box-shadow: 0 0 0 3px rgba(47, 111, 235, 0.14);
}
.lib-btn:disabled {
  opacity: 0.5;
  cursor: default;
}
.lib-btn:disabled:hover {
  background: #fff;
  border-color: rgba(0, 0, 0, 0.08);
  color: #3a3d42;
}
.lib-btn.primary {
  border-color: #2f6feb;
  background: #2f6feb;
  color: #fff;
}
.lib-btn.primary:hover {
  background: #2a63d4;
  border-color: #2a63d4;
  box-shadow: 0 4px 12px rgba(47, 111, 235, 0.3);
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
  aspect-ratio: 3 / 4;
  background: linear-gradient(140deg, #dfe9fb 0%, #c9d9f4 100%);
  color: #45629a;
  overflow: hidden;
  box-shadow: inset -6px 0 10px -6px rgba(0, 0, 0, 0.35);
}
.book-spine:has(.book-cover) {
  background: #f4f4f2;
}
.book-cover {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.book-cover.is-placeholder {
  object-fit: contain;
  padding: 14px;
  box-sizing: border-box;
}
.cover-fallback {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  height: 100%;
  padding: 12px 10px 14px;
  box-sizing: border-box;
  color: #fff;
  text-align: center;
}
.cover-format {
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.14em;
  opacity: 0.85;
  text-transform: uppercase;
}
.cover-title {
  align-self: center;
  padding: 8px 2px;
  max-height: 100%;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.35;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  -webkit-box-orient: vertical;
  word-break: break-word;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.22);
}
.cover-author {
  position: relative;
  padding-top: 10px;
  font-size: 10px;
  opacity: 0.85;
  max-width: 100%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.book-format {
  flex: 0 0 auto;
  padding: 1px 5px;
  font-size: 8.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: #2f6feb;
  background: rgba(47, 111, 235, 0.1);
  border-radius: 4px;
}
.book-meta {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 8px 10px 10px;
}
.book-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.book-name {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 11.5px;
  font-weight: 500;
  color: #2b2b2b;
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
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
.book-progress {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 1px;
}
.book-progress-bar {
  flex: 1 1 auto;
  height: 3px;
  border-radius: 2px;
  background: rgba(47, 111, 235, 0.15);
  overflow: hidden;
}
.book-progress-fill {
  height: 100%;
  border-radius: 2px;
  background: #2f6feb;
}
.book-progress-text {
  flex: 0 0 auto;
  font-size: 9.5px;
  color: #6c7a90;
  font-variant-numeric: tabular-nums;
}
.book-progress.import .book-progress-text {
  color: #2f6feb;
}
.book-progress-fill.import {
  background: linear-gradient(90deg, #2f6feb, #4d8bf5);
}
.book-progress-fill.import.failed {
  background: #d9534f;
}
.book-card.importing {
  cursor: progress;
}
.import-mask {
  position: absolute;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(30, 34, 40, 0.28);
  backdrop-filter: blur(1.5px);
  animation: info-fade 0.15s ease;
}
.import-card {
  width: 340px;
  max-width: calc(100vw - 48px);
  padding: 18px 20px 15px;
  box-sizing: border-box;
  border-radius: 14px;
  background: #fff;
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.22);
}
.import-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 10px;
}
.import-title {
  font-size: 13.5px;
  font-weight: 600;
  color: #2a2d31;
}
.import-percent {
  font-size: 12.5px;
  font-weight: 600;
  color: #2f6feb;
  font-variant-numeric: tabular-nums;
}
.import-track {
  height: 6px;
  border-radius: 3px;
  background: rgba(47, 111, 235, 0.14);
  overflow: hidden;
}
.import-fill {
  height: 100%;
  border-radius: 3px;
  background: linear-gradient(90deg, #2f6feb, #4d8bf5);
  transition: width 0.25s ease;
}
.import-list {
  margin: 12px 0 0;
  padding: 0;
  list-style: none;
  max-height: 132px;
  overflow-y: auto;
}
.import-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 5px 0;
  font-size: 12px;
  color: #4a4f57;
}
.import-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.import-stage {
  flex: 0 0 auto;
  font-size: 11px;
  color: #2f6feb;
}
.import-hint {
  margin: 11px 0 0;
  font-size: 11px;
  line-height: 1.5;
  color: #98a1ad;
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
  justify-content: space-between;
  gap: 6px;
  min-height: 18px;
}
.book-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
  margin-left: auto;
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
.info-label {
  flex: 0 0 52px;
  font-size: 12px;
  color: #888;
}
.info-file {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 12px;
  color: #3a3a3a;
}
.info-file.is-empty {
  color: #aaa;
  font-style: italic;
}
.info-open {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 9px;
  border: 1px solid #d6d2c8;
  border-radius: 7px;
  background: #fff;
  color: #4a5a74;
  font-size: 11.5px;
  cursor: pointer;
  transition: border-color 0.15s ease, color 0.15s ease, background 0.15s ease;
}
.info-open:hover:not(:disabled) {
  border-color: #2f6feb;
  color: #2f6feb;
  background: rgba(47, 111, 235, 0.06);
}
.info-open:disabled {
  opacity: 0.5;
  cursor: default;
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
.lib-btn.icon-btn {
  width: 32px;
  padding: 0;
  color: #5b6068;
}
.lib-btn.icon-btn:hover {
  color: #2f6feb;
}
.lib-btn.icon-btn svg {
  transition: transform 0.25s ease;
}
.lib-btn.icon-btn:hover svg {
  transform: rotate(45deg);
}
.settings-mask {
  position: absolute;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(20, 28, 45, 0.34);
  backdrop-filter: blur(2px);
  animation: info-fade 0.15s ease;
}
.settings-card {
  width: min(780px, 92vw);
  height: min(540px, 88vh);
  display: flex;
  flex-direction: column;
  border-radius: 16px;
  overflow: hidden;
  background: #fff;
  border: 1px solid rgba(255, 255, 255, 0.6);
  box-shadow: 0 24px 60px rgba(20, 30, 55, 0.3);
}
.settings-head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 22px;
  border-bottom: 1px solid rgba(0, 0, 0, 0.06);
}
.settings-title {
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: #2b2b2b;
}
.settings-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: #8a8f98;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}
.settings-close:hover {
  background: #f1f3f7;
  color: #333;
}
.settings-body {
  flex: 1;
  min-height: 0;
  display: flex;
}
.settings-menu {
  flex: 0 0 132px;
  align-self: stretch;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 16px 9px;
  box-sizing: border-box;
  overflow-y: auto;
  background: linear-gradient(180deg, #f7f8fb 0%, #f2f4f8 100%);
  border-right: 1px solid rgba(0, 0, 0, 0.06);
}
.settings-menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 36px;
  padding: 0 10px;
  box-sizing: border-box;
  border: none;
  border-radius: 9px;
  background: transparent;
  color: #6b7280;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
}
.settings-menu-item:hover {
  background: #e9edf4;
  color: #3a3f48;
}
.settings-menu-item.active {
  background: #fff;
  color: #2f6feb;
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(30, 45, 80, 0.1);
}
.settings-panel {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
  background: #fff;
}
.panel-inner {
  padding: 26px 30px 30px;
  color: #333;
}
.panel-head {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-bottom: 16px;
  margin-bottom: 20px;
  border-bottom: 1px solid rgba(0, 0, 0, 0.06);
}
.panel-title {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
  color: #24262b;
}
.panel-sub {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: #8a8f98;
}
.panel-block {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding: 16px 18px;
  margin-bottom: 12px;
  border: 1px solid rgba(0, 0, 0, 0.06);
  border-radius: 12px;
  background: #fafbfd;
}
.block-text {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}
.block-label {
  font-size: 13px;
  font-weight: 600;
  color: #24262b;
}
.block-desc {
  font-size: 12px;
  line-height: 1.6;
  color: #8a8f98;
}
.settings-action {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 14px;
  border: 1px solid #2f6feb;
  border-radius: 8px;
  background: #2f6feb;
  color: #fff;
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.15s ease, box-shadow 0.15s ease;
}
.settings-action:hover:not(:disabled) {
  background: #255dc9;
  box-shadow: 0 3px 10px rgba(47, 111, 235, 0.28);
}
.settings-action:disabled {
  opacity: 0.6;
  cursor: default;
}
.settings-action.ghost {
  border-color: rgba(0, 0, 0, 0.12);
  background: #fff;
  color: #4a4f57;
}
.settings-action.ghost:hover:not(:disabled) {
  background: #f6f8fb;
  border-color: rgba(47, 111, 235, 0.3);
  color: #2f6feb;
  box-shadow: none;
}
.block-actions {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 8px;
}
.block-actions.wide {
  width: 100%;
  justify-content: flex-end;
  margin-top: 14px;
}
.panel-block.column {
  flex-direction: column;
  align-items: stretch;
  gap: 0;
}
.block-tag {
  margin-left: 6px;
  padding: 1px 6px;
  border-radius: 5px;
  background: #eef2fb;
  font-size: 10.5px;
  font-weight: 500;
  color: #5b7fc7;
  vertical-align: 1px;
}
.block-path {
  margin-top: 3px;
  font-size: 11.5px;
  line-height: 1.5;
  color: #6f7681;
  font-family: ui-monospace, "Cascadia Mono", Consolas, monospace;
  word-break: break-all;
}
.panel-success {
  margin-top: 10px;
  padding: 8px 12px;
  border-radius: 8px;
  background: rgba(40, 150, 90, 0.1);
  font-size: 12px;
  color: #2c7a52;
}
.panel-error {
  margin-top: 10px;
  padding: 8px 12px;
  border-radius: 8px;
  background: rgba(200, 60, 60, 0.09);
  font-size: 12px;
  color: #a33;
}
.panel-note {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin-top: 16px;
  padding: 10px 12px;
  border-radius: 9px;
  background: #f4f6fa;
  font-size: 12px;
  line-height: 1.6;
  color: #7c828c;
}
.panel-note svg {
  flex: 0 0 auto;
  margin-top: 2px;
  color: #9aa2ae;
}
.about-hero {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 4px 0 16px;
}
.about-logo {
  width: 52px;
  height: 52px;
  border-radius: 12px;
  object-fit: cover;
  box-shadow: 0 4px 14px rgba(47, 111, 235, 0.18);
}
.about-name {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.about-app {
  font-size: 18px;
  font-weight: 600;
  color: #2f6feb;
}
.about-version {
  display: inline-block;
  align-self: flex-start;
  padding: 1px 7px;
  border-radius: 20px;
  background: #eef2fb;
  font-size: 11px;
  color: #5b7fc7;
}
.about-desc {
  margin: 0 0 14px;
  font-size: 13px;
  line-height: 1.75;
  color: #55595f;
}
.about-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 9px;
  font-size: 12.5px;
  line-height: 1.6;
  color: #6b7280;
}
.about-list li {
  position: relative;
  padding-left: 18px;
}
.about-list li::before {
  content: "";
  position: absolute;
  left: 3px;
  top: 7px;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #a9c2f0;
}
.about-links {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 18px;
  padding-top: 16px;
  border-top: 1px solid rgba(0, 0, 0, 0.06);
}
.about-links-label {
  font-size: 12px;
  font-weight: 600;
  color: #8a8f98;
  letter-spacing: 0.04em;
}
.about-link-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.about-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 12px;
  border: 1px solid rgba(0, 0, 0, 0.1);
  border-radius: 8px;
  background: #fff;
  color: #4a4f57;
  font-size: 12.5px;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}
.about-link:hover {
  background: #f6f8fb;
  border-color: rgba(47, 111, 235, 0.3);
  color: #2f6feb;
}
.about-link svg:last-child {
  color: #a8aeb8;
  transition: color 0.15s ease;
}
.about-link:hover svg:last-child {
  color: #2f6feb;
}
.donate-desc {
  margin: 0 0 18px;
  font-size: 13px;
  line-height: 1.75;
  color: #55595f;
}
.donate-grid {
  display: flex;
  justify-content: center;
  gap: 28px;
}
.donate-card {
  flex: 0 1 40%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}
.donate-qr {
  padding: 0;
  width: 100%;
  aspect-ratio: 3 / 4;
  max-width: 220px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(0, 0, 0, 0.08);
  border-radius: 12px;
  overflow: hidden;
  background: #fff;
  cursor: pointer;
  box-shadow: 0 3px 12px rgba(30, 45, 80, 0.08);
  transition: transform 0.18s ease, box-shadow 0.18s ease;
}
.donate-qr:hover {
  transform: translateY(-2px);
  box-shadow: 0 8px 22px rgba(30, 45, 80, 0.16);
}
.donate-qr img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.update-card {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 16px 18px;
  margin-bottom: 12px;
  border: 1px solid rgba(0, 0, 0, 0.06);
  border-radius: 12px;
  background: #fafbfd;
}
.update-icon {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 11px;
  background: #eef2fb;
  color: #5b7fc7;
}
.update-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.update-current {
  font-size: 13px;
  font-weight: 600;
  color: #24262b;
}
.update-state {
  font-size: 12px;
  color: #8a8f98;
}
.update-actions {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 8px;
}
.update-spin {
  animation: update-rotate 0.9s linear infinite;
}
@keyframes update-rotate {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}
.update-notes {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px 16px;
  margin-bottom: 12px;
  border: 1px solid rgba(0, 0, 0, 0.06);
  border-radius: 12px;
  background: #fff;
}
.update-notes-title {
  font-size: 13px;
  font-weight: 600;
  color: #24262b;
}
.update-progress {
  height: 6px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.08);
  overflow: hidden;
  margin-bottom: 12px;
}
.update-progress-bar {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #3d6bff, #5a8bff);
  transition: width 0.2s ease;
}
.update-download-error {
  margin-bottom: 12px;
  padding: 10px 12px;
  border-radius: 10px;
  background: #fdecec;
  color: #c0392b;
  font-size: 12px;
  line-height: 1.5;
  word-break: break-word;
}
.update-notes-body {
  margin: 0;
  max-height: 240px;
  overflow-y: auto;
  font-size: 12px;
  line-height: 1.6;
  color: #5a616b;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: inherit;
}
.update-link {
  padding: 0;
  margin-left: 4px;
  border: none;
  background: none;
  color: #2f6feb;
  font-size: 12px;
  cursor: pointer;
}
.update-link:hover {
  text-decoration: underline;
}
.donate-preview-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 16px;
  border-radius: 14px;
  background: #fff;
  box-shadow: 0 24px 60px rgba(20, 30, 55, 0.34);
}
.donate-preview-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  font-size: 13px;
  font-weight: 600;
  color: #2b2b2b;
}
.donate-preview-img {
  width: auto;
  max-width: 280px;
  max-height: 62vh;
  border-radius: 10px;
}
.donate-preview-hint {
  font-size: 12px;
  color: #8a8f98;
}
</style>