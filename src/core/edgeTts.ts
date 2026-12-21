const EDGE_SPEECH_URL = "wss://api.msedgeservices.com/tts/cognitiveservices/websocket/v1";
const EDGE_API_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const CHROMIUM_FULL_VERSION = "143.0.3650.75";
const CHROMIUM_MAJOR_VERSION = CHROMIUM_FULL_VERSION.split(".")[0];

const WIN_EPOCH_OFFSET = 11644473600;
const S_TO_NS = 1000000000;
const GEC_PREFIX_WORDS = [
  0x79706f43, 0x68676972, 0x43282074, 0x694d2029, 0x736f7263, 0x2074666f, 0x70726f43, 0x7461726f,
  0x2e6e6f69, 0x6c6c4120, 0x67697220, 0x20737468, 0x65736572, 0x64657672, 0x0000002e,
];
const GEC_PREFIX_LENGTH = 57;

const WS_INACTIVITY_TIMEOUT_MS = 30_000;
const MAX_RETRY = 2;

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();

const rol16 = (x: number) => ((x << 16) | (x >>> 16)) >>> 0;

const toWords = (bytes: Uint8Array) => {
  const padded = new Uint8Array(Math.ceil(bytes.length / 8) * 8);
  padded.set(bytes);
  const view = new DataView(padded.buffer);
  return Array.from({ length: padded.length / 4 }, (_, i) => view.getUint32(i * 4, true));
};

const cs64WordSwap = (words: number[], a: number, b: number) => {
  let acc = 0;
  let last = 0;
  for (let i = 0; i < words.length; i += 2) {
    const x = words[i]!;
    const y = words[i + 1]!;
    let t = rol16((Math.imul(rol16(x), 0xef0569fb) + Math.imul(x, a)) >>> 0);
    let q = Math.imul(t, 0x76f50f34) >>> 0;
    acc = (acc + Math.imul(rol16(q), 0xc3efea97) + q) >>> 0;
    t = rol16((Math.imul(rol16(y), 0xc31713db) + Math.imul(y, b)) >>> 0);
    q = Math.imul(t, 0x1881ce3c) >>> 0;
    last = (Math.imul(rol16(q), 0x35bd1ec9) + q) >>> 0;
    acc = (acc + last) >>> 0;
  }
  return [last, acc];
};

const cs64Reversible = (words: number[], a: number, b: number) => {
  let state = 0;
  let acc = 0;
  for (let i = 0; i < words.length; i += 2) {
    state = Math.imul(state + words[i]!, a) >>> 0;
    for (const c of [0xcf98b111, 0x87085b9f, 0x12ceb96d, 0x257e1d83]) {
      state = Math.imul(rol16(state), c) >>> 0;
    }
    let t = Math.imul(words[i + 1]! + state, b) >>> 0;
    t = Math.imul(rol16(t), 0xa27416f5) >>> 0;
    t = rol16(Math.imul(rol16(t), 0xd38396ff) >>> 0);
    acc = (acc + state) >>> 0;
    state = Math.imul(rol16(Math.imul(t, 0x7c932b89) >>> 0), 0xbfa49f69) >>> 0;
    acc = (acc + state) >>> 0;
  }
  return [state, acc];
};

async function generateSecMsGec(now = Date.now()) {
  let ticks = Math.floor(now / 1000);
  ticks += WIN_EPOCH_OFFSET;
  ticks -= ticks % 300;
  ticks *= S_TO_NS / 100;
  const suffix = new TextEncoder().encode(`${ticks.toFixed(0)}${EDGE_API_TOKEN}`);
  const data = new Uint8Array(GEC_PREFIX_LENGTH + suffix.length);
  const view = new DataView(data.buffer);
  GEC_PREFIX_WORDS.forEach((word, i) => view.setUint32(i * 4, word, true));
  data.set(suffix, GEC_PREFIX_LENGTH);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  const words = toWords(data);
  const [key0, key1] = toWords(digest);
  const a = (key0! | 1) >>> 0;
  const b = (key1! | 1) >>> 0;
  const [s0, s1] = cs64WordSwap(words, a, b);
  const [r0, r1] = cs64Reversible(words, a, b);
  const cs64 = new DataView(new ArrayBuffer(8));
  cs64.setUint32(0, s0! ^ r0!, true);
  cs64.setUint32(4, s1! ^ r1!, true);
  return `${toHex(new Uint8Array(cs64.buffer))}-${toHex(digest)}`;
}

const generateMuid = () => {
  const array = new Uint8Array(16);
  crypto.getRandomValues(array);
  return Array.from(array, (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
};

const generateConnectId = () => {
  const array = new Uint8Array(16);
  crypto.getRandomValues(array);
  return Array.from(array, (b) => b.toString(16).padStart(2, "0")).join("");
};

export const escapeXML = (text: string): string =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const genSSML = (lang: string, text: string, voice: string, rate: string) => {
  return `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='${lang}'><voice name='${voice}'><prosody pitch='+0Hz' rate='${rate}' volume='+0%'>${escapeXML(text)}</prosody></voice></speak>`;
};

const genSendContent = (headerObj: Record<string, string>, content: string) => {
  let header = "";
  for (const key of Object.keys(headerObj)) {
    header += `${key}: ${headerObj[key]}\r\n`;
  }
  return `${header}\r\n${content}`;
};

const getHeadersAndData = (message: string) => {
  const lines = message.split("\n");
  const headers: Record<string, string> = {};
  let body = "";
  let lineIdx = 0;
  for (lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx]!.trim();
    if (!line) break;
    const separatorIndex = line.indexOf(":");
    if (separatorIndex === -1) continue;
    const key = line.slice(0, separatorIndex).trim();
    const value = line.slice(separatorIndex + 1).trim();
    headers[key] = value;
  }
  for (lineIdx = lineIdx + 1; lineIdx < lines.length; lineIdx++) {
    body += lines[lineIdx] + "\n";
  }
  return { headers, body };
};

export interface EdgeTtsPayload {
  lang: string;
  text: string;
  voice: string;
  rate: string;
}

export interface EdgeTtsAudio {
  audio: ArrayBuffer;
  boundaries: { offset: number; duration: number; text: string }[];
}

const parseAudioMetadataBody = (body: string) => {
  try {
    const parsed = JSON.parse(body) as {
      Metadata?: { Type?: string; Data?: { Offset?: number; Duration?: number; text?: { Text?: string } } }[];
    };
    const boundaries: { offset: number; duration: number; text: string }[] = [];
    for (const entry of parsed.Metadata ?? []) {
      if (entry.Type !== "WordBoundary") continue;
      const offset = entry.Data?.Offset;
      const text = entry.Data?.text?.Text;
      if (typeof offset !== "number" || typeof text !== "string" || !text) continue;
      boundaries.push({ offset, duration: entry.Data?.Duration ?? 0, text });
    }
    return boundaries;
  } catch {
    return [];
  }
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchEdgeSpeechOnce({ lang, text, voice, rate }: EdgeTtsPayload): Promise<EdgeTtsAudio> {
  const connectId = generateConnectId();
  const params = new URLSearchParams({
    ConnectionId: connectId,
    "Ocp-Apim-Subscription-Key": EDGE_API_TOKEN,
    "Sec-MS-GEC": await generateSecMsGec(),
    "Sec-MS-GEC-Version": `2-${CHROMIUM_FULL_VERSION}`,
  });
  const url = `${EDGE_SPEECH_URL}?${params.toString()}`;
  const date = new Date().toString();
  const baseHeaders: Record<string, string> = {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" +
      ` (KHTML, like Gecko) Chrome/${CHROMIUM_MAJOR_VERSION}.0.0.0 Safari/537.36` +
      ` Edg/${CHROMIUM_MAJOR_VERSION}.0.0.0`,
    "Accept-Encoding": "gzip, deflate, br, zstd",
    "Accept-Language": "en-US,en;q=0.9",
    Pragma: "no-cache",
    "Cache-Control": "no-cache",
    Origin: "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold",
    Cookie: `muid=${generateMuid()};`,
  };
  const configHeaders = {
    "Content-Type": "application/json; charset=utf-8",
    Path: "speech.config",
    "X-Timestamp": date,
  };
  const contentHeaders = {
    "Content-Type": "application/ssml+xml",
    Path: "ssml",
    "X-RequestId": connectId,
    "X-Timestamp": date,
  };
  const configContent = JSON.stringify({
    context: {
      synthesis: {
        audio: {
          metadataoptions: { sentenceBoundaryEnabled: false, wordBoundaryEnabled: true },
          outputFormat: "audio-24khz-48kbitrate-mono-mp3",
        },
      },
    },
  });
  const config = genSendContent(configHeaders, configContent);
  const content = genSendContent(contentHeaders, genSSML(lang, text, voice, rate));

  const { default: TauriWebSocket } = await import("@tauri-apps/plugin-websocket");
  const ws = await TauriWebSocket.connect(url, { headers: baseHeaders });

  return new Promise<EdgeTtsAudio>((resolve, reject) => {
    let settled = false;
    let unlisten: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let audioData = new ArrayBuffer(0);
    const boundaries: EdgeTtsAudio["boundaries"] = [];

    const cleanup = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      unlisten?.();
      unlisten = null;
      void ws.disconnect().catch(() => {});
    };
    const settle = (complete: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      complete();
    };
    const arm = () => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        settle(() => reject(new Error("WebSocket timed out waiting for audio.")));
      }, WS_INACTIVITY_TIMEOUT_MS);
    };

    const appendBinary = (buffer: ArrayBufferLike) => {
      const dataView = new DataView(buffer);
      const headerLength = dataView.getInt16(0);
      if (buffer.byteLength > headerLength + 2) {
        const newBody = buffer.slice(2 + headerLength);
        const merged = new Uint8Array(audioData.byteLength + newBody.byteLength);
        merged.set(new Uint8Array(audioData), 0);
        merged.set(new Uint8Array(newBody), audioData.byteLength);
        audioData = merged.buffer;
      }
    };

    (async () => {
      try {
        unlisten = await ws.addListener((msg) => {
          if (settled) return;
          arm();
          if (typeof msg === "string") {
            return settle(() => reject(new Error(`WebSocket error occurred: ${msg}`)));
          }
          if (msg.type === "Text") {
            const { headers, body } = getHeadersAndData(msg.data as string);
            if (headers["Path"] === "audio.metadata") {
              boundaries.push(...parseAudioMetadataBody(body.trim()));
            } else if (headers["Path"] === "turn.end") {
              settle(() => {
                if (!audioData.byteLength) {
                  return reject(new Error("No audio data received."));
                }
                resolve({ audio: audioData, boundaries });
              });
            }
          } else if (msg.type === "Binary") {
            const data: unknown = msg.data;
            if (data instanceof Uint8Array) {
              appendBinary(data.buffer);
            } else if (data instanceof ArrayBuffer) {
              appendBinary(data);
            } else if (Array.isArray(data)) {
              appendBinary(new Uint8Array(data).buffer);
            }
          } else if (msg.type === "Close") {
            settle(() => reject(new Error("WebSocket closed before audio completed.")));
          }
        });
        arm();
        await ws.send(config);
        await ws.send(content);
      } catch (error) {
        settle(() => reject(new Error(`WebSocket error occurred: ${error}`)));
      }
    })();
  });
}

export async function fetchEdgeSpeech(payload: EdgeTtsPayload): Promise<EdgeTtsAudio> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= MAX_RETRY; attempt++) {
    try {
      return await fetchEdgeSpeechOnce(payload);
    } catch (e) {
      lastError = e;
      if (attempt < MAX_RETRY) await sleep(300 * (attempt + 1));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

const cache = new Map<string, Promise<EdgeTtsAudio>>();
const CACHE_LIMIT = 60;

export function fetchEdgeSpeechCached(payload: EdgeTtsPayload): Promise<EdgeTtsAudio> {
  const key = `${payload.voice}|${payload.rate}|${payload.text}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const task = fetchEdgeSpeech(payload).catch((e) => {
    cache.delete(key);
    throw e;
  });
  cache.set(key, task);
  if (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return task;
}

export function audioToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}