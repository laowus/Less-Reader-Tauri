import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { onBeforeUnmount, ref } from "vue";
import { audioToBase64, fetchEdgeSpeechCached } from "./edgeTts";
import {
  adjacentBlock,
  atBookEnd,
  cancelFollow,
  blockByIndex,
  currentBlockInfo,
  currentPageIndex,
  followSentence,
  goToBlock,
  holdAutoFollow,
  highlightSentence,
  clearHighlight,
  revealBlock,
  onPageChange,
  pageStartChunk,
  chunksFrom,
  lastSentenceIndexOf,
  sentenceOf,
  chapterSentenceStats,
  currentSectionIndex,
  turnPage,
  type BlockLocation,
} from "./useReader";

export interface TtsVoice {
  short: string;
  label: string;
  lang: string;
  system?: boolean;
  sysId?: string;
}

const VOICES: TtsVoice[] = [
  { short: "zh-CN-XiaoxiaoNeural", label: "晓晓（女声·温柔）", lang: "zh-CN" },
  { short: "zh-CN-XiaoyiNeural", label: "晓伊（女声·活泼）", lang: "zh-CN" },
  { short: "zh-CN-YunxiNeural", label: "云希（男声·年轻）", lang: "zh-CN" },
  { short: "zh-CN-YunjianNeural", label: "云健（男声·浑厚）", lang: "zh-CN" },
  { short: "zh-CN-YunyangNeural", label: "云扬（男声·新闻）", lang: "zh-CN" },
  { short: "zh-CN-YunxiaNeural", label: "云童（男童）", lang: "zh-CN" },
  { short: "zh-CN-liaoning-XiaobeiNeural", label: "晓北（东北女声）", lang: "zh-CN" },
  { short: "zh-CN-shaanxi-XiaoniNeural", label: "晓妮（陕西女声）", lang: "zh-CN" },
  { short: "zh-HK-HiuGaaiNeural", label: "曉佳（粤语女声）", lang: "zh-HK" },
  { short: "zh-HK-WanLungNeural", label: "雲龍（粤语男声）", lang: "zh-HK" },
  { short: "zh-TW-HsiaoChenNeural", label: "曉臻（台湾女声）", lang: "zh-TW" },
  { short: "zh-TW-YunJheNeural", label: "雲哲（台湾男声）", lang: "zh-TW" },
  { short: "en-US-JennyNeural", label: "Jenny（英语女声）", lang: "en-US" },
  { short: "en-US-GuyNeural", label: "Guy（英语男声）", lang: "en-US" },
];

export const ttsVoices = VOICES;

interface SystemVoiceInfo {
  index: number;
  id: string;
  name: string;
  lang: string;
  gender: string;
}

function systemVoiceLabel(v: SystemVoiceInfo): string {
  let short = v.name;
  const m = v.name.match(/Microsoft\s+([A-Za-z]+)\s+Desktop/i);
  if (m) short = m[1];
  const langLabel =
    v.lang === "zh-CN"
      ? "中文"
      : v.lang === "en-US"
        ? "英文"
        : v.lang === "zh-TW"
          ? "台湾"
          : v.lang === "zh-HK"
            ? "粤语"
            : v.lang || "其他";
  const gender = v.gender && v.gender !== "未知" ? v.gender : "语音";
  return `系统·${short}（${gender}·${langLabel}）`;
}

function systemVoicesToOptions(list: SystemVoiceInfo[]): TtsVoice[] {
  return list
    .filter((v) => v.id)
    .map((v) => ({
      short: `sys:${v.id}`,
      label: systemVoiceLabel(v),
      lang: v.lang || "",
      system: true,
      sysId: v.id,
    }));
}

export function findVoice(short: string): TtsVoice | undefined {
  return ttsVoicesList.value.find((v) => v.short === short);
}

const RATE_OPTIONS = [
  { value: "-30%", label: "慢 0.7x" },
  { value: "-15%", label: "0.85x" },
  { value: "+0%", label: "1.0x" },
  { value: "+15%", label: "1.15x" },
  { value: "+30%", label: "1.3x" },
  { value: "+50%", label: "1.5x" },
  { value: "+85%", label: "快 1.85x" },
];

export const ttsRateOptions = RATE_OPTIONS;

export const ttsVoicesList = ref<TtsVoice[]>(VOICES);
export const ttsVoice = ref(localStorage.getItem("hreader:tts-voice") || VOICES[0].short);
export const ttsRate = ref(localStorage.getItem("hreader:tts-rate") || "+0%");
export const ttsSpeaking = ref(false);
export const ttsError = ref("");
export const ttsCurrentText = ref("");
export const ttsProgress = ref({ done: 0, total: 0, section: -1 });
export const ttsPlaying = ref(false);
export const ttsReminder = ref<BlockLocation | null>(null);
export const ttsReminderText = ref("");
export const ttsReminderVisible = ref(false);

let systemFailed = false;

export async function loadSystemVoices() {
  try {
    const list = await invoke<SystemVoiceInfo[]>("tts_system_voices");
    if (!Array.isArray(list) || !list.length) return;
    const opts = systemVoicesToOptions(list);
    ttsVoicesList.value = [...VOICES, ...opts];
    if (ttsVoice.value.startsWith("sys:")) {
      const still = opts.some((v) => v.short === ttsVoice.value);
      if (!still) {
        ttsVoice.value = VOICES[0].short;
        localStorage.setItem("hreader:tts-voice", ttsVoice.value);
      }
    }
  } catch (e) {
    console.warn("[tts] load system voices failed", e);
  }
}

function normalizeRate(rate: string): string {
  const raw = String(rate ?? "").trim();
  const m = raw.match(/^([+-]?)([\d.]+)(%?)$/);
  if (!m) return "+0%";
  const sign = m[1] === "-" ? "-" : "+";
  return `${sign}${Math.round(parseFloat(m[2]!))}%`;
}

function pickFallbackVoice(sysLang: string): string {
  const want =
    sysLang === "zh-TW"
      ? "zh-TW-HsiaoChenNeural"
      : sysLang === "zh-HK"
        ? "zh-HK-HiuGaaiNeural"
        : sysLang === "en-US"
          ? "en-US-JennyNeural"
          : "zh-CN-XiaoxiaoNeural";
  return want;
}

function isUnspeakable(text: string): boolean {
  const t = (text ?? "").trim();
  if (!t) return true;
  // 去掉所有非文字内容（标点、符号、空白）后没有任何字母/汉字/数字，
  // 说明这句话只有省略号、问号、引号等，朗读无意义，直接跳过。
  return !t.replace(/[\p{P}\p{S}\s]/gu, "").length;
}

export function friendlyError(raw: string): string {
  const text = String(raw ?? "").trim();
  if (!text) return "朗读出错，请稍后重试";
  const lower = text.toLowerCase();
  if (lower.includes("stream closed") || lower.includes("no turn.end")) {
    return "网络波动，语音服务连接中断，会自动重试";
  }
  if (lower.includes("timeout") || lower.includes("超时")) {
    return "语音服务响应超时，请检查网络后重试";
  }
  if (
    lower.includes("network") ||
    lower.includes("econn") ||
    lower.includes("fetch") ||
    lower.includes("dns") ||
    lower.includes("连接")
  ) {
    return "网络连接失败，请检查网络后重试";
  }
  if (lower.includes("empty") || lower.includes("空音频")) {
    return "该段文字无法合成语音，已自动跳过";
  }
  if (lower.includes("系统语音") || lower.includes("sapi")) {
    return "系统语音不可用，已自动切换到在线语音";
  }
  if (lower.includes("read") || lower.includes("malloc") || lower.includes("play")) {
    return "音频播放失败，请重试";
  }
  if (/\b[a-z]{3,}\b/i.test(text) && !/[\u4e00-\u9fa5]/.test(text)) {
    return "朗读服务暂时不可用，请稍后重试";
  }
  return text;
}

interface Chunk {
  block: Element;
  clip?: boolean;
  sentIndex: number;
  text: string;
}

let audio: HTMLAudioElement | null = null;
let queue: Chunk[] = [];
let seq = 0;
let runGen = 0;
let recallTimer: ReturnType<typeof setTimeout> | null = null;
let activeId: string | null = null;
// 同时记录该音频对应的块与句，便于对齐「声音 / 高亮」。
let pendingAudio: { id: string; url: string; chunk: Chunk } | null = null;
// 正在合成/等待结果的那一句（主串行流程使用），结果回来时据此建立 pendingAudio。
let inflightChunk: Chunk | null = null;
let lastChunk: Chunk | null = null;
// 预合成槽：当前句播放期间，后台先合成下一句，播完后可直接接续，消除句间停顿。
let prefetch: { chunk: Chunk; url: string; id: string } | null = null;
let prefetching = false;
let unlisten: UnlistenFn | null = null;
let wantMore = true;
let speakingBlock: Element | null = null;
let speakingSentIndex = 0;
let followPaused = false;
let dynPos: { section: number; index: number; sentIndex: number; text: string } | null = null;
let spokenCursor = new WeakMap<Element, number>();

type UnlistenFn = () => void;

const base64ToUrl = (b64: string) => {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const head = bytes.length >= 12 ? String.fromCharCode(...bytes.slice(0, 4)) : "";
  const mime = head === "RIFF" ? "audio/wav" : "audio/mpeg";
  const blob = new Blob([bytes], { type: mime });
  return URL.createObjectURL(blob);
};

function ensureAudio() {
  if (audio) return audio;
  audio = new Audio();
  audio.addEventListener("ended", () => {
    ttsPlaying.value = false;
    const gen = runGen;
    // 只释放「正在播」的那份音频地址，不能清空预取槽，
    // 否则下一页已准备好的下一句会被误删，句间衔接失效。
    if (pendingAudio) {
      URL.revokeObjectURL(pendingAudio.url);
      pendingAudio = null;
    }
    activeId = null;
    // 若有已预合成的下一句，直接接续播放，实现句间零等待；
    // 否则退回原串行流程（会等待一次合成）。
    if (playPrefetched(gen)) return;
    playNext();
  });
  audio.addEventListener("error", () => {
    ttsPlaying.value = false;
    if (ttsSpeaking.value) ttsError.value = "音频播放失败";
  });
  audio.addEventListener("playing", () => {
    if (ttsSpeaking.value) ttsPlaying.value = true;
  });
  audio.addEventListener("pause", () => {
    ttsPlaying.value = false;
  });
  return audio;
}

function releasePending() {
  if (pendingAudio) {
    URL.revokeObjectURL(pendingAudio.url);
    pendingAudio = null;
  }
  // 预取音频同样需要释放，避免暂停/跳段后残留占用与错播。
  if (prefetch) {
    URL.revokeObjectURL(prefetch.url);
    prefetch = null;
  }
  prefetching = false;
}

function resolveLiveBlock(chunk: Chunk): Element | null {
  // 先按朗读记录的章节/块序号取块。用户手动翻到别的章节后，原块即便仍连接，
  // 也已不在当前视野；dynPos 记录的才是朗读真正所在的位置。
  const section = dynPos?.section ?? -1;
  const index = dynPos?.index ?? -1;
  if (section >= 0 && index >= 0) {
    const el = blockByIndex(section, index);
    if (el) return el;
  }
  // 定位不到时才退回原块（可能已离屏），高亮虽看不见，但朗读本身不会中断。
  if (chunk.block && chunk.block.isConnected) return chunk.block;
  return speakingBlock && speakingBlock.isConnected ? speakingBlock : chunk.block;
}

async function markChunk(chunk: Chunk | null, gen: number) {
  if (!chunk) return;
  if (gen !== runGen) return;
  // 高亮必须锚定在「句子真正被切分出来的那个块」chunk.block 上：
  // chunk.sentIndex 是该块内 splitSentences 的序号，chunk.text 是该序号对应的文本。
  // 若改用 resolveLiveBlock 推算出的块去配 chunk.sentIndex，一旦该块的段落序号与
  // dynPos 记录的序号错位（块被重渲染、段数变化、blockAt 末位钳位等），取出的句子
  // 就和音频/弹窗文本不是同一句，出现「声音与高亮不一致」。因此优先用 chunk.block，
  // 并始终带上 chunk.text 作为定位文本，彻底避免两套序号互相串用。
  const hlBlock = chunk.block && chunk.block.isConnected ? chunk.block : resolveLiveBlock(chunk);
  if (!hlBlock || !hlBlock.isConnected) {
    console.warn("[tts] no live block for highlight", { sentIndex: chunk.sentIndex });
    return;
  }
  // 朗读是动态推进的：每合成一句都要更新「朗读动态位置」。
  // 用句子真实所属块 hlBlock 的章节/段落序号来刷新。块「已连接」不等于「朗读内容
  // 仍在原章」：手动翻章后旧块常被重新渲染并保留，此时其章节号已变成当前页的章，
  // 若照搬会把 dynPos 记成错误章节，导致「返回朗读位置」跳到手动翻到的那一章。
  // 因此仅当块章节与已记录的章节一致（同一章内的新块）时才刷新章节/段落序号。
  const info = currentBlockInfo(hlBlock);
  const consistent =
    info != null &&
    (dynPos == null || dynPos.section < 0 || info.section === dynPos.section);
  dynPos = {
    section: consistent ? info.section : dynPos?.section ?? currentSectionIndex(),
    index: consistent ? info.index : dynPos?.index ?? 0,
    sentIndex: chunk.sentIndex,
    text: chunk.text,
  };
  if (speakingBlock !== hlBlock) speakingBlock = hlBlock;
  speakingSentIndex = chunk.sentIndex;
  highlightSentence(hlBlock, chunk.sentIndex, chunk.text || undefined);
  ttsCurrentText.value = chunk.text;
  rememberPosition();
  if (followPaused) {
    return;
  }
  ttsReminderVisible.value = false;
  const releaseHold = holdAutoFollow();
  try {
    await followSentence(hlBlock, chunk.sentIndex, chunk.text || undefined);
  } finally {
    releaseHold();
  }
}

async function onResult(payload: { id?: string; audio?: string; error?: string; skipped?: boolean }) {
  console.debug("[tts] result", { id: payload.id, activeId, ok: !!payload.audio, err: payload.error, skipped: payload.skipped });
  if (!payload.id) return;
  if (payload.id !== activeId) return;
  if (!ttsSpeaking.value) return;
  if (payload.skipped) {
    activeId = null;
    releasePending();
    void requestNext();
    return;
  }
  if (payload.error) {
    ttsError.value = friendlyError(payload.error);
    releasePending();
    ttsSpeaking.value = false;
    return;
  }
  if (!payload.audio) return;
  const url = base64ToUrl(payload.audio);
  const chunk = inflightChunk;
  inflightChunk = null;
  releasePending();
  pendingAudio = { id: payload.id, url, chunk: chunk ?? lastChunk ?? { block: document.body, sentIndex: 0, text: "" } };
  const a = ensureAudio();
  a.src = url;
  ttsPlaying.value = false;
  a.play().catch((e) => {
    console.warn("[tts] play failed", e);
    ttsError.value = friendlyError(String(e));
  });
  // 本句已开始播放，立刻预合成下一句，让句间无缝衔接。
  void prefetchNext(runGen);
}

/**
 * 依据当前朗读句刷新「本章进度」：done 为章内已读句数（含当前句），
 * total 为本渲染章节的总句数；跨章时 total 与 section 一并更新。
 */
function syncChapterProgress(block: Element | null, sentIndex: number) {
  const stats = chapterSentenceStats(block, sentIndex + 1);
  if (!stats.total) return;
  const section = currentSectionIndex();
  ttsProgress.value.section = section;
  ttsProgress.value.total = stats.total;
  ttsProgress.value.done = stats.before;
}

async function refillFromPage(): Promise<boolean> {
  const takeFresh = () => {
    const anchor = speakingBlock ?? queue[0]?.block ?? null;
    if (!anchor || !anchor.isConnected) return [];
    const anchorSent = speakingBlock
      ? speakingSentIndex + 1
      : (spokenCursor.get(anchor) ?? 0) + 1;
    const raw = chunksFrom(anchor, anchorSent);
    return raw.filter((c) => {
      const spoken = spokenCursor.get(c.block);
      return spoken === undefined || c.sentIndex > spoken;
    });
  };
  const first = takeFresh();
  if (first.length) {
    queue.push(...first);
    return true;
  }
  if (!ttsSpeaking.value || !wantMore || followPaused || atBookEnd()) return false;
  const before = currentPageIndex();
  const releaseHold = holdAutoFollow();
  try {
    await turnPage(true, true);
    await delay(420);
    if (!ttsSpeaking.value || !wantMore) return false;
    const after = currentPageIndex();
    if (!queue.length && after === before && atBookEnd()) return false;
    console.debug("[tts] turned", { before, after });
    const starter = pageStartChunk();
    if (!starter) return false;
    speakingBlock = starter.block;
    speakingSentIndex = starter.sentIndex;
    if (starter.clip && starter.text) {
      queue.push({ block: starter.block, sentIndex: starter.sentIndex, text: starter.text, clip: true });
      const fresh = chunksFrom(starter.block, starter.sentIndex + 1);
      if (!fresh.length && !queue.length) return false;
      queue.push(...fresh);
      return true;
    }
    const fresh = chunksFrom(starter.block, starter.sentIndex);
    if (!fresh.length) return false;
    queue.push(...fresh);
    return true;
  } finally {
    releaseHold();
  }
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 选出当前实际使用的语音配置（系统语音不可用时回退到在线语音）。
 */
function resolveVoice() {
  const voiceOpt = findVoice(ttsVoice.value);
  const edgeVoice = voiceOpt?.system
    ? findVoice(pickFallbackVoice(voiceOpt.lang))
    : voiceOpt;
  return { voiceOpt, edgeVoice };
}

/**
 * 预合成下一句：当前句还在播放时，后台先向 TTS 服务请求下一句音频。
 * - 只读取队首但不出队，避免与正式播放流程争抢顺序；
 * - 结果存入 prefetch，播完当前句即可零等待接续；
 * - 任一环节的世代号变化（暂停/跳段/停止）都会使本次结果作废。
 */
async function prefetchNext(gen: number) {
  if (prefetch || prefetching) return;
  if (!ttsSpeaking.value || !wantMore) return;
  if (!queue.length) {
    if (!(await refillFromPage())) return;
    if (gen !== runGen || !queue.length) return;
  }
  const chunk = queue[0];
  // 队首是纯标点/符号句时无需预取，交给主循环跳过并推进到下一句。
  if (isUnspeakable(chunk.text)) return;
  prefetching = true;
  try {
    const { voiceOpt, edgeVoice } = resolveVoice();
    if (voiceOpt?.system && !systemFailed) {
      try {
        const b64 = await invoke<string>("tts_system_speak", {
          text: chunk.text,
          id: voiceOpt.sysId,
          rate: ttsRate.value,
        });
        if (gen !== runGen) return;
        prefetch = { chunk, url: base64ToUrl(b64), id: `tts-${++seq}` };
        return;
      } catch (e) {
        console.warn("[tts] system prefetch failed", e);
        systemFailed = true;
      }
    }
    const payload = await fetchEdgeSpeechCached({
      lang: edgeVoice?.lang || "zh-CN",
      text: chunk.text,
      voice: edgeVoice?.short || ttsVoice.value,
      rate: normalizeRate(ttsRate.value),
    });
    if (gen !== runGen) return;
    prefetch = {
      chunk,
      url: base64ToUrl(audioToBase64(payload.audio)),
      id: `tts-${++seq}`,
    };
  } catch (e) {
    console.warn("[tts] prefetch failed", e);
  } finally {
    prefetching = false;
  }
}

/**
 * 播放已预取好的下一句：出队、推进进度、高亮（不阻塞），并继续预取再下一句。
 */
function playPrefetched(gen: number) {
  if (!prefetch) return false;
  const { chunk, url, id } = prefetch;
  prefetch = null;
  // 队首应与预取的块一致；若已变化（如队列被替换），丢弃预取结果。
  if (!queue.length || queue[0].block !== chunk.block || queue[0].sentIndex !== chunk.sentIndex) {
    URL.revokeObjectURL(url);
    return false;
  }
  queue.shift();
  activeId = id;
  spokenCursor.set(chunk.block, chunk.sentIndex);
  syncChapterProgress(chunk.block, chunk.sentIndex);
  void markChunk(chunk, gen);
  lastChunk = chunk;
  pendingAudio = { id, url, chunk };
  const a = ensureAudio();
  a.src = url;
  ttsPlaying.value = false;
  a.play().catch((e) => {
    console.warn("[tts] play failed", e);
    ttsError.value = friendlyError(String(e));
  });
  void prefetchNext(gen);
  return true;
}

async function requestNext() {
  if (!ttsSpeaking.value || !wantMore) return;
  // 只阻止「已经在播」或「已有待播音频」的情况；
  // 预取是后台任务，不能阻止主播放流程，否则预取期间会卡住朗读。
  if (pendingAudio || activeId) return;
  const gen = runGen;
  if (!queue.length) {
    if (!(await refillFromPage())) {
      if (gen === runGen) ttsSpeaking.value = false;
      return;
    }
    if (gen !== runGen) return;
  }
  if (prefetch && playPrefetched(gen)) return;
  while (ttsSpeaking.value && wantMore && !pendingAudio && !activeId) {
    if (gen !== runGen) return;
    const chunk = queue.shift();
    if (!chunk) {
      if (!(await refillFromPage())) {
        if (gen === runGen) ttsSpeaking.value = false;
        return;
      }
      if (gen !== runGen) return;
      continue;
    }
    // 纯标点/符号句（如「……」「？！」）朗读无意义，跳过不进合成，避免后端报错。
    if (isUnspeakable(chunk.text)) {
      if (prefetch && prefetch.chunk === chunk) {
        URL.revokeObjectURL(prefetch.url);
        prefetch = null;
      }
      spokenCursor.set(chunk.block, chunk.sentIndex);
      syncChapterProgress(chunk.block, chunk.sentIndex);
      continue;
    }
    // 主流程抢到了队首句，说明正在进行的预取结果已过时，释放避免错播。
    if (prefetch && prefetch.chunk === chunk) {
      URL.revokeObjectURL(prefetch.url);
      prefetch = null;
    }
    const id = `tts-${++seq}`;
    activeId = id;
    inflightChunk = chunk;
    lastChunk = chunk;
    spokenCursor.set(chunk.block, chunk.sentIndex);
    syncChapterProgress(chunk.block, chunk.sentIndex);
    const { voiceOpt, edgeVoice } = resolveVoice();
    // 高亮与自动跟随不阻塞合成链路，把滚动与请求并行，缩短句间延迟。
    void markChunk(chunk, gen);
    if (gen !== runGen) return;
    if (voiceOpt?.system && !systemFailed) {
      try {
        const b64 = await invoke<string>("tts_system_speak", {
          text: chunk.text,
          id: voiceOpt.sysId,
          rate: ttsRate.value,
        });
        if (gen !== runGen) return;
        await onResult({ id, audio: b64 });
        continue;
      } catch (e) {
        console.warn("[tts] system speak failed, fallback to edge", e);
        systemFailed = true;
      }
    }
    try {
      const payload = await fetchEdgeSpeechCached({
        lang: edgeVoice?.lang || "zh-CN",
        text: chunk.text,
        voice: edgeVoice?.short || ttsVoice.value,
        rate: normalizeRate(ttsRate.value),
      });
      if (gen !== runGen) return;
      await onResult({ id, audio: audioToBase64(payload.audio) });
      continue;
    } catch (e) {
      console.warn("[tts] edge speak failed", e);
      ttsError.value = friendlyError(String(e));
      ttsSpeaking.value = false;
      activeId = null;
      return;
    }
  }
}

/**
 * 朗读块或朗读动态位置所在章节的序号；未知时返回 -1。
 * 注意：块「已连接」不代表还在朗读那一章——翻到下一章后，该段常随相邻页一起被
 * 重新渲染/保留下来，所以必须与 dynPos.section（合成每句时记录的真实章节）对照，
 * 只有两者一致才认块上的章节，否则用 dynPos 的章节。
 */
function speakingSection(): number {
  const onBlock = speakingBlock && speakingBlock.isConnected ? currentBlockInfo(speakingBlock) : null;
  if (onBlock && (dynPos == null || onBlock.section === dynPos.section)) return onBlock.section;
  if (dynPos) return dynPos.section;
  return onBlock?.section ?? -1;
}

function playNext() {
  activeId = null;
  ttsPlaying.value = false;
  requestNext();
}

/**
 * 按指定文本重新合成一句音频，返回 object URL。
 * 系统语音失败时回退在线语音，避免对齐过程直接报错中断。
 */
async function synthLine(line: string): Promise<string> {
  const { voiceOpt, edgeVoice } = resolveVoice();
  if (voiceOpt?.system && !systemFailed) {
    try {
      const b64 = await invoke<string>("tts_system_speak", {
        text: line,
        id: voiceOpt.sysId,
        rate: ttsRate.value,
      });
      return base64ToUrl(b64);
    } catch (e) {
      console.warn("[tts] system speak failed, fallback to edge", e);
      systemFailed = true;
    }
  }
  const payload = await fetchEdgeSpeechCached({
    lang: edgeVoice?.lang || "zh-CN",
    text: line,
    voice: edgeVoice?.short || ttsVoice.value,
    rate: normalizeRate(ttsRate.value),
  });
  return base64ToUrl(audioToBase64(payload.audio));
}

/**
 * 把「已合成但未播完的音频」重新对齐到当前高亮句。
 * 回到朗读位置后，预取槽与在播音频里存的都可能是翻页期间的旧句，
 * 若直接沿用，就会出现声音与高亮不同步。这里按新句重新合成并替换：
 * - 预取槽命中同块同句：换掉它的音频，播完当前句即可无缝接上正确内容；
 * - 在播音频命中：立刻用新合成的内容接替，使声音马上对齐高亮。
 * 其余情况（音频属于更早的句子）不动，由正常播放流程自然推进到正确句。
 */
async function realignAudio(block: Element, sentIndex: number, line: string, gen: number) {
  const hit = (c: Chunk | undefined): c is Chunk =>
    Boolean(c && c.block === block && c.sentIndex === sentIndex && c.text !== line);
  const plan = (prefetch && hit(prefetch.chunk) ? "prefetch" : null) ?? (pendingAudio && hit(pendingAudio.chunk) ? "pending" : null);
  if (!plan) return;
  try {
    const url = await synthLine(line);
    if (gen !== runGen) {
      URL.revokeObjectURL(url);
      return;
    }
    if (plan === "prefetch" && prefetch && hit(prefetch.chunk)) {
      URL.revokeObjectURL(prefetch.url);
      prefetch = { ...prefetch, chunk: { ...prefetch.chunk, text: line }, url };
      if (pendingAudio && hit(pendingAudio.chunk)) {
        // 在播音频同样指向待对齐的句：直接把预取结果提前播出，声音立刻对上高亮。
        URL.revokeObjectURL(pendingAudio.url);
        pendingAudio = { id: prefetch.id, url, chunk: prefetch.chunk };
        prefetch = null;
        activeId = pendingAudio.id;
        audio?.pause();
        const a = ensureAudio();
        a.src = url;
        void a.play().catch((e) => console.warn("[tts] realign play failed", e));
      }
      return;
    }
    if (pendingAudio && hit(pendingAudio.chunk)) {
      URL.revokeObjectURL(pendingAudio.url);
      pendingAudio = { ...pendingAudio, chunk: { ...pendingAudio.chunk, text: line }, url };
      audio?.pause();
      const a = ensureAudio();
      a.src = url;
      void a.play().catch((e) => console.warn("[tts] realign play failed", e));
    }
  } catch (e) {
    console.warn("[tts] realign failed", e);
  }
}
function rememberPosition(force = false) {
  if (!force && !ttsSpeaking.value) return;
  // 优先用「朗读动态位置」：它由每句合成时更新，即便旧页 DOM 已卸载也保持最新，
  // 保证隔很久再点「回到朗读位置」时，跳回的是当前正在读的句，而非翻页瞬间的旧句。
  if (dynPos) {
    ttsReminder.value = { ...dynPos };
    ttsReminderText.value = dynPos.text || ttsCurrentText.value;
    return;
  }
  const block = speakingBlock ?? (queue[0]?.block ?? null);
  if (!block || !block.isConnected) return;
  const info = currentBlockInfo(block);
  if (!info) return;
  ttsReminder.value = {
    section: info.section,
    index: info.index,
    text: blockText(block),
    sentIndex: speakingSentIndex,
  };
  ttsReminderText.value = ttsCurrentText.value;
}

export function clearReminder() {
  ttsReminder.value = null;
  ttsReminderText.value = "";
  ttsReminderVisible.value = false;
}

export function handleManualPageChange() {
  if (followPaused) return;
  const block = speakingBlock && speakingBlock.isConnected ? speakingBlock : null;
  if (!block) {
    // 朗读块已卸载：翻到其它章节时必然不在当前页，需要提示条；
    // 但同一章节内若新渲染的块已承接朗读（speakingBlock 已换新），
    // 朗读内容其实还在当前页，此时不应提示。
    const sameSection = speakingSection() === currentSectionIndex();
    if (!sameSection && ttsSpeaking.value && wantMore) {
      followPaused = true;
      cancelFollow();
      ttsReminderVisible.value = true;
    }
    return;
  }
  // 章节已变而朗读块仍在：块可能落在离屏的相邻页，交给下面的可视区域判断。
  const sectionChanged = speakingSection() !== currentSectionIndex();
  // 朗读块仍在当前可视区域内，说明朗读内容没被翻走，无需提示条。
  const rr = block.getBoundingClientRect();
  const vh = window.innerHeight || document.documentElement.clientHeight || 0;
  const vw = window.innerWidth || document.documentElement.clientWidth || 0;
  const inViewport = rr.height > 0 && rr.width > 0 && rr.bottom > 0 && rr.top < vh && rr.right > 0 && rr.left < vw;
  rememberPosition(true);
  // 只有当朗读块确实落在当前可视区域内、且章节未变时，才说明朗读内容还在眼前。
  const stillVisible = inViewport && !sectionChanged;
  if (ttsSpeaking.value && wantMore) {
    followPaused = true;
    cancelFollow();
    ttsReminderVisible.value = !stillVisible;
  }
}

export async function resumeSpeak() {
  const loc = ttsReminder.value;
  const text = loc?.text ?? "";
  clearReminder();
  followPaused = false;
  if (ttsSpeaking.value && wantMore) {
    // 仍在朗读：手动翻页离开后，需要真正把视口导航回朗读句所在块，
    // 再高亮记忆句，而不是仅在（可能已离屏的）旧块上重画高亮。
    if (loc) {
      const target = await revealBlock(loc);
      if (target && target.isConnected) {
        // 跳回后队列里可能残留旧页/旧章节的块实例（跨章时其 sentIndex 与新块不对应）。
        // 清空待读队列（预取槽保留：它可能正对应待高亮的这句，由 realignAudio 校正）。
        queue = [];
        speakingBlock = target;
        speakingSentIndex = loc.sentIndex ?? 0;
        // 朗读基准同步回记忆句，避免下一句记到翻页期间的动态位置。
        const info = currentBlockInfo(target);
        dynPos = {
          section: info ? info.section : loc.section,
          index: info ? info.index : loc.index,
          sentIndex: speakingSentIndex,
          text: sentenceOf(target, speakingSentIndex) || loc.text,
        };
        highlightSentence(target, speakingSentIndex);
        // 声音与高亮对齐：翻页期间已合成的下一句/正在播的音频可能还是旧句，
        // 这里按高亮句重新合成，让出声内容立刻跟上高亮，避免「声音与高亮不一致」。
        const line = sentenceOf(target, speakingSentIndex);
        if (line) await realignAudio(target, speakingSentIndex, line, runGen);
        await followSentence(target, speakingSentIndex);
        return;
      }
    }
    const block = speakingBlock && speakingBlock.isConnected ? speakingBlock : null;
    if (block) {
      highlightSentence(block, speakingSentIndex);
      await followSentence(block, speakingSentIndex);
    }
    return;
  }
  // 已暂停/停止：从记忆的句子位置重新合成并播放，而不是只做高亮。
  await speakFromLocation(loc, text);
}

async function speakFromLocation(loc: BlockLocation | null, text: string) {
  if (recallTimer) {
    clearTimeout(recallTimer);
    recallTimer = null;
  }
  wantMore = false;
  ttsSpeaking.value = false;
  ttsPlaying.value = false;
  runGen += 1;
  activeId = null;
  queue = [];
  releasePending();
  if (audio) audio.pause();
  followPaused = false;
  let block: Element | null = null;
  let startSent = 0;
  // 跨页句的「本页可见片段」：非空时作为首个待读块，取代整句。
  let clipText: string | null = null;
  if (loc) {
    block = await goToBlock(loc);
    startSent = loc.sentIndex ?? 0;
  } else {
    const first = pageStartChunk();
    if (first) {
      block = first.block;
      startSent = first.sentIndex;
      if (first.clip && first.text) clipText = first.text;
    }
  }
  await delay(280);
  if (!block || !block.isConnected) {
    const first = pageStartChunk();
    block = first?.block ?? adjacentBlock(null, 1);
    startSent = first?.sentIndex ?? 0;
  }
  if (!block) return;
  {
    const rr = block.getBoundingClientRect();
    const vh = window.innerHeight || document.documentElement.clientHeight || 0;
    const visibleByPage = !loc && rr.height > 0 && rr.bottom > 0 && rr.top < vh;
    if (!visibleByPage) await followSentence(block, startSent);
  }
  speakingBlock = block;
  speakingSentIndex = startSent;
  spokenCursor.set(block, startSent - 1);
  ttsProgress.value = { done: 0, total: 0, section: -1 };
  ttsError.value = "";
  syncChapterProgress(block, startSent);
  // 起点句统一入队：跨页句用本页可见片段，整句则用原文，
  // 后续句子由 refillFromPage 从「该句 + 1」继续，保证不漏读首句。
  if (clipText) {
    queue.push({ block, sentIndex: startSent, text: clipText });
  } else {
    const line = sentenceOf(block, startSent);
    if (line) queue.push({ block, sentIndex: startSent, text: line });
  }
  ttsCurrentText.value = text || clipText || blockText(block);
  wantMore = true;
  ttsSpeaking.value = true;
  if (!unlisten) {
    unlisten = await listen<{ id?: string; audio?: string; error?: string; skipped?: boolean }>(
      "tts://result",
      (e) => void onResult(e.payload),
    );
  }
  await requestNext();
}

export function speakFromPageStart() {
  if (ttsSpeaking.value) return;
  clearReminder();
  void speakFromLocation(null, "");
}

export async function startSpeak() {
  if (ttsSpeaking.value) return;
  clearReminder();
  await speakFromLocation(null, "");
}

export function pauseSpeak() {
  followPaused = false;
  runGen += 1;
  if (recallTimer) {
    clearTimeout(recallTimer);
    recallTimer = null;
  }
  wantMore = false;
  ttsSpeaking.value = false;
  ttsPlaying.value = false;
  activeId = null;
  audio?.pause();
  rememberPosition(true);
  ttsReminderVisible.value = false;
}

/**
 * 「上一句 / 下一句」：在当前阅读位置的基础上按句步进，而不是换段重读。
 * - 前进/后退越出本段时，自动跨到相邻段落的首句 / 末句；
 * - 不写 9999 之类的魔法标记，只把已读游标对齐到目标句之前；
 * - 作废旧世代并清空队列/预取，保证旧音频立即失效，新句从头合成。
 */
export async function speakFromBlock(delta: 1 | -1) {
  const block = currentBlock();
  if (!block) return;
  // 以「当前正在读的句」为基准移动指针，而非移动到相邻段落的开头。
  const baseSent = speakingBlock === block ? speakingSentIndex : 0;
  let targetBlock = block;
  let targetSent = baseSent + delta;
  const lastOfBlock = lastSentenceIndexOf(block);
  if (targetSent > lastOfBlock) {
    // 越过段尾：跳到下一段第 0 句。
    const next = adjacentBlock(block, 1);
    if (!next) return;
    targetBlock = next;
    targetSent = 0;
  } else if (targetSent < 0) {
    // 越过段首：跳到上一段的最后一句。
    const prev = adjacentBlock(block, -1);
    if (!prev) return;
    targetBlock = prev;
    targetSent = Math.max(0, lastSentenceIndexOf(prev));
  }
  clearReminder();
  followPaused = false;
  wantMore = false;
  ttsSpeaking.value = false;
  ttsPlaying.value = false;
  runGen += 1;
  if (recallTimer) {
    clearTimeout(recallTimer);
    recallTimer = null;
  }
  activeId = null;
  inflightChunk = null;
  queue = [];
  releasePending();
  audio?.pause();
  await followSentence(targetBlock, targetSent);
  speakingBlock = targetBlock;
  speakingSentIndex = targetSent;
  spokenCursor.set(targetBlock, targetSent - 1);
  ttsProgress.value = { done: 0, total: 0, section: -1 };
  ttsError.value = "";
  syncChapterProgress(targetBlock, targetSent);
  // 把目标句本身作为首个待读项入队，后续由 refillFromPage 从下一句续接，
  // 与 speakFromLocation 的初始入队方式保持一致。
  const targetLine = sentenceOf(targetBlock, targetSent);
  if (targetLine) {
    queue.push({ block: targetBlock, sentIndex: targetSent, text: targetLine });
  }
  ttsCurrentText.value = targetLine ?? blockText(targetBlock);
  wantMore = true;
  ttsSpeaking.value = true;
  if (!unlisten) {
    unlisten = await listen<{ id?: string; audio?: string; error?: string; skipped?: boolean }>(
      "tts://result",
      (e) => void onResult(e.payload),
    );
  }
  await requestNext();
}

function currentBlock(): Element | null {
  if (speakingBlock && speakingBlock.isConnected) return speakingBlock;
  const chunks = queue;
  if (chunks.length && chunks[0].block.isConnected) return chunks[0].block;
  return null;
}

function blockText(block: Element): string {
  const text = (block.textContent ?? "").replace(/\s+/g, " ").trim();
  const sentences = text.match(/[^。！？…!?；;\n]+[。！？…!?；;\n]?/g);
  return sentences?.[0] ?? text;
}

export function stopSpeak() {
  clearReminder();
  followPaused = false;
  runGen += 1;
  if (recallTimer) {
    clearTimeout(recallTimer);
    recallTimer = null;
  }
  wantMore = false;
  ttsSpeaking.value = false;
  ttsPlaying.value = false;
  queue = [];
  activeId = null;
  speakingBlock = null;
  inflightChunk = null;
  lastChunk = null;
  spokenCursor = new WeakMap();
  ttsCurrentText.value = "";
  ttsProgress.value = { done: 0, total: 0, section: -1 };
  releasePending();
  if (audio) {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
  }
  clearHighlight();
}

export function setTtsVoice(v: string) {
  ttsVoice.value = v;
  localStorage.setItem("hreader:tts-voice", v);
  if (findVoice(v)?.system) systemFailed = false;
  if (ttsSpeaking.value) {
    const block = speakingBlock;
    if (block && block.isConnected) {
      const info = currentBlockInfo(block);
      if (info) {
        const loc = { section: info.section, index: info.index, text: blockText(block) };
        const text = ttsCurrentText.value;
        followPaused = false;
        void speakFromLocation(loc, text);
        return;
      }
    }
    pauseSpeak();
  }
}

export function setTtsRate(r: string) {
  ttsRate.value = r;
  localStorage.setItem("hreader:tts-rate", r);
  if (ttsSpeaking.value) {
    const block = speakingBlock;
    if (block && block.isConnected) {
      const info = currentBlockInfo(block);
      if (info) {
        const loc = { section: info.section, index: info.index, text: blockText(block) };
        const text = ttsCurrentText.value;
        followPaused = false;
        void speakFromLocation(loc, text);
        return;
      }
    }
    pauseSpeak();
  }
}

export function useTts() {
  const offPageChange = onPageChange((page, programmatic) => {
    console.debug("[tts] onPageChange", { page, programmatic, followPaused, speaking: ttsSpeaking.value, hasReminder: !!ttsReminder.value, hasBlock: !!speakingBlock });
    if (programmatic) return;
    if (followPaused) return;
    if (!speakingBlock && !ttsSpeaking.value && !ttsReminder.value) return;
    handleManualPageChange();
  });
  onBeforeUnmount(() => {
    offPageChange();
    stopSpeak();
    unlisten?.();
    unlisten = null;
  });
  return {
    ttsVoicesList,
    ttsVoice,
    ttsRate,
    ttsSpeaking,
    ttsError,
    ttsCurrentText,
    ttsProgress,
    ttsPlaying,
    ttsRateOptions,
    ttsReminder,
    ttsReminderText,
    ttsReminderVisible,
    startSpeak,
    pauseSpeak,
    stopSpeak,
    speakFromBlock,
    resumeSpeak,
    speakFromPageStart,
    clearReminder,
    setTtsVoice,
    setTtsRate,
    loadSystemVoices,
  };
}