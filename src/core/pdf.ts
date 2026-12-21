import type { PDFDocumentProxy } from "pdfjs-dist";
import workerSrc from "pdfjs-dist/build/pdf.worker.min.mjs?url";
const assetBase = import.meta.env.BASE_URL || "/";
const cMapUrl = `${assetBase}pdfjs/cmaps/`;
const standardFontDataUrl = `${assetBase}pdfjs/standard_fonts/`;

type PdfModule = typeof import("pdfjs-dist");

let pdfModule: PdfModule | null = null;

async function loadPdfjs(): Promise<PdfModule> {
  if (!pdfModule) {
    pdfModule = await import("pdfjs-dist");
    pdfModule.GlobalWorkerOptions.workerSrc = workerSrc;
  }
  return pdfModule;
}

function documentOptions(data: Uint8Array) {
  return {
    data,
    isEvalSupported: false,
    cMapUrl,
    cMapPacked: true,
    standardFontDataUrl,
    useSystemFonts: true,
    useWorkerFetch: false,
  };
}

export interface PdfTocNode {
  label: string;
  href: string;
  subitems?: PdfTocNode[];
}

export interface PdfRelocateDetail {
  fraction: number;
  index: number;
}

const FALLBACK_ASPECT = 595 / 842;
const PREVIEW_MAX_SIZE = 480;
const previewCache = new Map<string, Promise<string | undefined>>();

function hexToRgb(hex: string): [number, number, number] {
  const s = (hex || "").replace("#", "");
  const full = s.length === 3 ? s.split("").map((c) => c + c).join("") : s;
  const r = parseInt(full.slice(0, 2), 16) || 0;
  const g = parseInt(full.slice(2, 4), 16) || 0;
  const b = parseInt(full.slice(4, 6), 16) || 0;
  return [r, g, b];
}

function parseDestIndex(dest: unknown): number | null {
  if (!dest) return null;
  if (Array.isArray(dest)) {
    const first = dest[0];
    if (typeof first === "object" && first !== null) {
      const num = (first as { num?: unknown }).num;
      return typeof num === "number" ? num : null;
    }
    if (typeof first === "number") return first;
  }
  return null;
}

export async function renderPageToDataUrl(
  doc: PDFDocumentProxy,
  pageNumber: number,
  maxSize: number,
): Promise<string | undefined> {
  try {
    const page = await doc.getPage(pageNumber);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.max(0.01, Math.min(maxSize / base.width, maxSize / base.height));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const context = canvas.getContext("2d");
    if (!context) return undefined;
    await page.render({ canvasContext: context, viewport }).promise;
    return canvas.toDataURL("image/jpeg", 0.82);
  } catch {
    return undefined;
  }
}

export async function readPdfMetadata(
  source: File | ArrayBuffer,
): Promise<{ title?: string; author?: string; cover?: string }> {
  const pdfjs = await loadPdfjs();
  const data = source instanceof Blob ? await source.arrayBuffer() : source;
  const loadingTask = pdfjs.getDocument(documentOptions(new Uint8Array(data)));
  try {
    const doc = await loadingTask.promise;
    const { info } = await doc.getMetadata().catch(() => ({ info: undefined }));
    const meta = info as { Title?: string; Author?: string } | undefined;
    return {
      title: meta?.Title?.trim() || undefined,
      author: meta?.Author?.trim() || undefined,
      cover: await renderPageToDataUrl(doc, 1, PREVIEW_MAX_SIZE),
    };
  } finally {
    void loadingTask.destroy().catch(() => undefined);
  }
}

export function makePdfBook(doc: PDFDocumentProxy, file: File): unknown {
  const geometryCache = new Map<number, Promise<{ width: number; height: number }>>();
  const aspect = async (index: number): Promise<number> => {
    let g = geometryCache.get(index);
    if (!g) {
      g = doc
        .getPage(index + 1)
        .then((page) => {
          const viewport = page.getViewport({ scale: 1 });
          return { width: viewport.width, height: viewport.height };
        })
        .catch(() => ({ width: 595, height: 842 }));
      geometryCache.set(index, g);
    }
    const { width, height } = await g;
    return height > 0 ? width / height : FALLBACK_ASPECT;
  };

  const resolveDest = async (dest: unknown): Promise<number> => {
    let raw = dest;
    if (typeof dest === "string") raw = await doc.getDestination(dest).catch(() => null);
    const index = parseDestIndex(raw);
    return index != null && index >= 0 ? index : 0;
  };

  let tocPromise: Promise<PdfTocNode[]> | null = null;
  const loadToc = async (): Promise<PdfTocNode[]> => {
    const outline = await doc.getOutline().catch(() => null);
    if (!outline?.length) return [];
    const walk = async (items: typeof outline): Promise<PdfTocNode[]> => {
      const nodes: PdfTocNode[] = [];
      for (const item of items) {
        const index = await resolveDest(item.dest);
        const node: PdfTocNode = {
          label: (item.title ?? "").trim() || `第 ${index + 1} 页`,
          href: `page:${index + 1}`,
        };
        if (item.items?.length) {
          const children = await walk(item.items);
          if (children.length) node.subitems = children;
        }
        nodes.push(node);
      }
      return nodes;
    };
    return walk(outline);
  };

  return {
    metadata: { title: file.name.replace(/\.pdf$/i, "") || file.name },
    rendition: { layout: "pre-paginated", spread: "none" },
    getPageAspect: aspect,
    sections: Array.from({ length: doc.numPages }, (_, i) => ({ id: i })),
    get toc() {
      if (!tocPromise) tocPromise = loadToc();
      return tocPromise;
    },
    resolveHref: (href: string) => {
      const m = /^page:(\d+)/.exec(href ?? "");
      const page = m ? Number(m[1]) : 1;
      return { index: Math.max(0, Math.min(doc.numPages - 1, page - 1)) };
    },
    splitTOCHref: (href: string): [string, null] => [href, null],
    getTOCFragment: (doc: Document): Element => doc.body,
    async getCover(theme?: string): Promise<Blob | undefined> {
      try {
        const rgb = hexToRgb(theme ?? "");
        const key = `${file.name}-${file.size}-${rgb.join(",")}`;
        let p = previewCache.get(key);
        if (!p) {
          p = renderPageToDataUrl(doc, 1, PREVIEW_MAX_SIZE);
          previewCache.set(key, p);
        }
        const dataUrl = await p;
        if (!dataUrl) return undefined;
        return await (await fetch(dataUrl)).blob();
      } catch {
        return undefined;
      }
    },
  };
}

export interface PdfRendererHandle {
  element: HTMLElement;
  ready: Promise<PDFDocumentProxy>;
  next: () => Promise<void>;
  prev: () => Promise<void>;
  goTo: (index: number) => Promise<void>;
  goToFraction: (fraction: number) => Promise<void>;
  currentIndex: () => number;
  totalPages: () => number;
  setBackground: (bg: string) => void;
  setSnap: (on: boolean) => void;
  destroy: () => void;
}

interface PageSlot {
  index: number;
  canvas: HTMLCanvasElement;
  rendered: boolean;
  rendering: boolean;
}

export function createPdfRenderer(
  source: File | ArrayBuffer,
  options: {
    background: string;
    snap?: boolean;
    onRelocate: (d: PdfRelocateDetail) => void;
  },
): PdfRendererHandle {
  let background = options.background;
  const snapOn = () => options.snap !== false;
  const host = document.createElement("div");
  host.style.cssText = "display:block;width:100%;height:100%;position:relative;overflow:hidden;";

  const scroller = document.createElement("div");
  scroller.style.cssText =
    "position:absolute;inset:0;overflow:auto;display:flex;flex-direction:column;" +
    "align-items:center;padding:24px 0;box-sizing:border-box;scrollbar-width:thin;" +
    `${snapOn() ? "scroll-snap-type:y mandatory;scroll-padding-top:24px;" : ""}`;
  host.appendChild(scroller);

  let loadingTask: ReturnType<PdfModule["getDocument"]> | null = null;
  let doc: PDFDocumentProxy | null = null;
  let destroyed = false;
  let aspect = FALLBACK_ASPECT;
  let currentIndex = 0;
  let generation = 0;
  let queueRaf = 0;
  let scrollRaf = 0;
  let resizeRaf = 0;
  const slots: PageSlot[] = [];

  const totalPages = () => doc?.numPages ?? 0;

  const emit = (reason: string) => {
    const total = totalPages();
    if (!total) return;
    const fraction = total > 1 ? currentIndex / (total - 1) : 0;
    options.onRelocate({ fraction, index: currentIndex });
    void reason;
  };

  const visibleLayer = (): PageSlot[] => {
    const top = scroller.scrollTop - 600;
    const bottom = scroller.scrollTop + scroller.clientHeight + 600;
    return slots.filter((slot) => {
      const t = slot.canvas.offsetTop;
      const b = t + slot.canvas.offsetHeight;
      return b >= top && t <= bottom;
    });
  };

  const indexFromScroll = (): number => {
    if (!slots.length) return 0;
    const mid = scroller.scrollTop + scroller.clientHeight / 2;
    let best = 0;
    let bestDist = Infinity;
    for (const slot of slots) {
      const t = slot.canvas.offsetTop;
      const b = t + slot.canvas.offsetHeight;
      const dist = mid < t ? t - mid : mid > b ? mid - b : 0;
      if (dist < bestDist) {
        bestDist = dist;
        best = slot.index;
      }
    }
    return best;
  };

  const renderSlot = async (slot: PageSlot, gen: number) => {
    if (!doc || destroyed || slot.rendered || slot.rendering || gen !== generation) return;
    slot.rendering = true;
    try {
      const page = await doc.getPage(slot.index + 1);
      if (gen !== generation || destroyed) return;
      const cssWidth = slot.canvas.clientWidth || 1;
      const base = page.getViewport({ scale: 1 });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const scale = (cssWidth / base.width) * dpr;
      const viewport = page.getViewport({ scale });
      slot.canvas.width = Math.max(1, Math.floor(viewport.width));
      slot.canvas.height = Math.max(1, Math.floor(viewport.height));
      const context = slot.canvas.getContext("2d");
      if (!context) return;
      await page.render({ canvasContext: context, viewport }).promise;
      slot.rendered = true;
    } catch {
      /* 渲染失败时保留空白占位 */
    } finally {
      slot.rendering = false;
    }
  };

  const scheduleRender = () => {
    if (queueRaf) cancelAnimationFrame(queueRaf);
    const run = () => {
      queueRaf = 0;
      if (destroyed) return;
      const targets = visibleLayer().filter((s) => !s.rendered && !s.rendering);
      if (!targets.length) return;
      void Promise.all(targets.slice(0, 2).map((s) => renderSlot(s, generation)));
      if (targets.length > 2) queueRaf = requestAnimationFrame(run);
    };
    queueRaf = requestAnimationFrame(run);
  };

  const layout = () => {
    if (!slots.length) return;
    const availW = Math.max(160, scroller.clientWidth - 32);
    const availH = Math.max(160, scroller.clientHeight - 48);
    const cssW = Math.max(160, Math.min(availW, availH * aspect));
    const cssH = Math.round(cssW / aspect);
    for (const slot of slots) {
      slot.canvas.style.width = `${Math.round(cssW)}px`;
      slot.canvas.style.height = `${cssH}px`;
      slot.rendered = false;
    }
    generation += 1;
    scheduleRender();
  };

  const buildSlots = async () => {
    if (!doc) return;
    const probe = await doc.getPage(1).catch(() => null);
    if (probe) {
      const viewport = probe.getViewport({ scale: 1 });
      if (viewport.height > 0) aspect = viewport.width / viewport.height;
    }
    slots.length = 0;
    for (let i = 0; i < doc.numPages; i++) {
      const canvas = document.createElement("canvas");
      canvas.style.cssText =
        `display:block;flex:0 0 auto;border-radius:2px;margin:0 0 16px 0;` +
        `box-shadow:0 2px 12px rgba(0,0,0,0.14);background:${background};` +
        `${snapOn() ? "scroll-snap-align:center;" : ""}`;
      scroller.appendChild(canvas);
      slots.push({ index: i, canvas, rendered: false, rendering: false });
    }
    layout();
  };

  const goToIndex = async (index: number) => {
    if (!slots.length) return;
    const target = Math.max(0, Math.min(slots.length - 1, index));
    const slot = slots[target]!;
    currentIndex = target;
    if (typeof scroller.scrollTo === "function") {
      scroller.scrollTo({ top: Math.max(0, slot.canvas.offsetTop - 24), behavior: "auto" });
    } else {
      scroller.scrollTop = Math.max(0, slot.canvas.offsetTop - 24);
    }
    scheduleRender();
  };

  scroller.addEventListener("scroll", () => {
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      if (!slots.length) return;
      currentIndex = indexFromScroll();
      emit("scroll");
      scheduleRender();
    });
  });

  const observer = new ResizeObserver(() => {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = 0;
      layout();
    });
  });
  observer.observe(scroller);

  const ready = (async (): Promise<PDFDocumentProxy> => {
    const pdfjs = await loadPdfjs();
    const data = source instanceof Blob ? await source.arrayBuffer() : source;
    loadingTask = pdfjs.getDocument(documentOptions(new Uint8Array(data)));
    doc = await loadingTask.promise;
    if (destroyed) return doc;
    await buildSlots();
    emit("load");
    return doc;
  })();

  return {
    element: host,
    ready,
    next: async () => {
      await goToIndex(currentIndex + 1);
      emit("page");
    },
    prev: async () => {
      await goToIndex(currentIndex - 1);
      emit("page");
    },
    goTo: async (index: number) => {
      await goToIndex(index);
      emit("page");
    },
    goToFraction: async (fraction: number) => {
      const total = totalPages();
      if (total <= 1) return;
      await goToIndex(Math.round(fraction * (total - 1)));
      emit("page");
    },
    currentIndex: () => currentIndex,
    totalPages,
    setBackground: (bg: string) => {
      background = bg;
      for (const slot of slots) slot.canvas.style.background = bg;
    },
    setSnap: (on: boolean) => {
      options.snap = on;
      scroller.style.scrollSnapType = on ? "y mandatory" : "none";
      for (const slot of slots) slot.canvas.style.scrollSnapAlign = on ? "center" : "none";
    },
    destroy: () => {
      destroyed = true;
      generation += 1;
      if (queueRaf) cancelAnimationFrame(queueRaf);
      if (scrollRaf) cancelAnimationFrame(scrollRaf);
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      observer.disconnect();
      void loadingTask?.destroy().catch(() => undefined);
      host.remove();
    },
  };
}