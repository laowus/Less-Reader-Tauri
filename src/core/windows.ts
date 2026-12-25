import { getAllWebviewWindows, WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

const pendingLabels = new Set<string>();

const BOOK_ID_KEY = "hreader:book-id:";

function storeBookId(key: string, id: string) {
  if (!key || !id) return;
  try {
    localStorage.setItem(BOOK_ID_KEY + readerKeyOf(key), id);
  } catch {
    /* 存储失败时忽略 */
  }
}

export function readStoredBookId(key: string): string {
  try {
    return localStorage.getItem(BOOK_ID_KEY + readerKeyOf(key)) ?? "";
  } catch {
    return "";
  }
}

export function readerKeyOf(path: string): string {
  return path.replace(/\\/g, "/").toLowerCase();
}

async function reserveWindowLabel(prefix: string): Promise<string> {
  const labels = new Set((await getAllWebviewWindows()).map((w) => w.label));
  let index = 0;
  while (labels.has(`${prefix}-${index}`) || pendingLabels.has(`${prefix}-${index}`)) {
    index += 1;
  }
  const label = `${prefix}-${index}`;
  pendingLabels.add(label);
  return label;
}

export async function openReaderWindow(path: string, id: string, title?: string): Promise<void> {
  const label = await reserveWindowLabel("reader");
  storeBookId(path, id);
  const params = new URLSearchParams();
  params.set("book", path);
  params.set("id", id);
  params.set("label", label);

  const devUrl = import.meta.env.VITE_DEV_SERVER_URL as string | undefined;
  const url = devUrl ? `${devUrl}?${params.toString()}` : `?${params.toString()}`;

  const win = new WebviewWindow(label, {
    url,
    title: title ?? "简书",
    width: 900,
    height: 700,
    minWidth: 480,
    minHeight: 480,
    center: true,
    resizable: true,
    decorations: false,
    titleBarStyle: "overlay",
    hiddenTitle: true,
  });
  win.once("tauri://created", () => {
    pendingLabels.delete(label);
  });
  win.once("tauri://error", (e) => {
    pendingLabels.delete(label);
    console.error("[window] create reader window failed", e);
  });
}

export function readerBookParams(): { path: string; id: string } | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const path = params.get("book");
    if (!path) return null;
    return { path, id: params.get("id") ?? "" };
  } catch {
    return null;
  }
}

export function editorBookParams(): { path: string; title: string; id: string } | null {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get("mode") !== "editor") return null;
    const path = params.get("book");
    if (!path) return null;
    return { path, title: params.get("title") ?? "", id: params.get("id") ?? "" };
  } catch {
    return null;
  }
}

export async function openEditorWindow(path: string, id: string, title?: string): Promise<void> {
  const label = await reserveWindowLabel("editor");
  storeBookId(path, id);
  const params = new URLSearchParams();
  params.set("mode", "editor");
  params.set("book", path);
  params.set("id", id);
  params.set("title", title ?? "");
  params.set("label", label);

  const devUrl = import.meta.env.VITE_DEV_SERVER_URL as string | undefined;
  const url = devUrl ? `${devUrl}?${params.toString()}` : `?${params.toString()}`;

  const win = new WebviewWindow(label, {
    url,
    title: title ?? "编辑导出",
    width: 960,
    height: 680,
    minWidth: 560,
    minHeight: 420,
    center: true,
    resizable: true,
    decorations: false,
  });
  win.once("tauri://created", () => {
    pendingLabels.delete(label);
  });
  win.once("tauri://error", (e) => {
    pendingLabels.delete(label);
    console.error("[window] create editor window failed", e);
  });
}

export function isReaderWindow(): boolean {
  try {
    return getCurrentWindow().label.startsWith("reader");
  } catch {
    return false;
  }
}

export async function destroyCurrentWindow(): Promise<void> {
  await getCurrentWindow().destroy();
}

export function buildWindowToken(label: string): string {
  return `${label}-${Date.now().toString(36)}`;
}

export const BOOK_UPDATED_EVENT = "hreader:book-updated";

export interface BookUpdatedPayload {
  id: string;
  path: string;
}

export async function broadcastBookUpdated(id: string, path: string): Promise<void> {
  try {
    await emit(BOOK_UPDATED_EVENT, { id, path } satisfies BookUpdatedPayload);
  } catch {
    /* 广播失败时忽略 */
  }
}

export async function listenBookUpdated(
  handler: (payload: BookUpdatedPayload) => void,
): Promise<() => void> {
  try {
    const un = await listen<BookUpdatedPayload>(BOOK_UPDATED_EVENT, (event) => {
      if (event.payload) handler(event.payload);
    });
    return un;
  } catch {
    return () => undefined;
  }
}