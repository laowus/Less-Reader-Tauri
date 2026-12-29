import { fake } from "foliate-js/epubcfi.js";
import {
  detectTxtLanguage,
  resolveSupportedEncoding,
  txtCharsetOf,
} from "./txt";

const XHTML_NS = "http://www.w3.org/1999/xhtml";

const SECTION_STYLE = `
img { max-width: 100%; height: auto; }
pre { white-space: pre-wrap; overflow-wrap: break-word; }
pre, code { font-family: monospace; }
table { border-collapse: collapse; }
th, td { border: 1px solid currentColor; padding: 0.2em 0.5em; }
blockquote { margin-inline: 1em; }
`;

const wrapXhtml = (inner: string, dir: "ltr" | "rtl"): string =>
  '<?xml version="1.0" encoding="utf-8"?>\n' +
  `<html xmlns="${XHTML_NS}"${dir === "rtl" ? ' dir="rtl"' : ""}><head><meta charset="utf-8"/>` +
  `<style>${SECTION_STYLE}</style></head><body>${inner}</body></html>`;

const slugify = (text: string): string =>
  text
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/[\s_]+/g, "-")
    .replace(/^-+|-+$/g, "") || "section";

const isExternalUri = (uri: string): boolean => /^(?:https?|mailto|tel):/i.test(uri);

interface TocNode {
  label: string;
  href: string;
  subitems?: TocNode[];
}

type HtmlSection = {
  id: string;
  cfi: string;
  size: number;
  linear: string;
  load: () => string;
  loadText: () => Promise<string>;
  createDocument: () => Promise<Document>;
};

export interface HtmlBookMetadata {
  title?: string;
  author?: string;
  language?: string;
  identifier?: string;
}

export function buildHtmlBook(
  safeHtml: string,
  metadata: HtmlBookMetadata,
  dir: "ltr" | "rtl" = "ltr",
): unknown {
  const docBody = new DOMParser().parseFromString(safeHtml, "text/html").body;
  const language =
    metadata.language?.trim() || detectTxtLanguage(docBody.textContent ?? "");

  const idEls = Array.from(docBody.querySelectorAll("[id]")).filter((el) => el.id);
  const originalIds = new Set(idEls.map((el) => el.id));
  const usedIds = new Set<string>();
  const uniqueId = (base: string): string => {
    let id = base;
    let n = 1;
    while (usedIds.has(id) || (id !== base && originalIds.has(id))) id = `${base}-${n++}`;
    usedIds.add(id);
    return id;
  };
  for (const el of idEls) el.id = uniqueId(el.id);

  const headingEls = Array.from(docBody.querySelectorAll("h1, h2, h3, h4, h5, h6"));
  for (const h of headingEls) {
    if (!h.id) h.id = uniqueId(slugify(h.textContent ?? ""));
  }

  const hasContent = (nodes: ChildNode[]): boolean =>
    nodes.some(
      (n) =>
        n.nodeType === Node.ELEMENT_NODE ||
        (n.nodeType === Node.TEXT_NODE && !!n.textContent?.trim()),
    );
  const groups: ChildNode[][] = [];
  let current: ChildNode[] = [];
  for (const node of Array.from(docBody.childNodes)) {
    if (node.nodeType === Node.ELEMENT_NODE && (node as Element).tagName === "H1") {
      if (hasContent(current)) groups.push(current);
      current = [node];
    } else {
      current.push(node);
    }
  }
  if (hasContent(current)) groups.push(current);
  if (groups.length === 0) groups.push([]);

  const serializer = new XMLSerializer();
  const idMap = new Map<string, number>();
  const xhtml = groups.map((nodes, index) => {
    for (const node of nodes) {
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      const el = node as Element;
      if (el.id) idMap.set(el.id, index);
      for (const child of Array.from(el.querySelectorAll("[id]"))) {
        if (child.id) idMap.set(child.id, index);
      }
    }
    return wrapXhtml(nodes.map((n) => serializer.serializeToString(n)).join(""), dir);
  });

  const root: TocNode[] = [];
  const stack: { level: number; subitems: TocNode[] }[] = [{ level: 0, subitems: root }];
  for (const h of headingEls) {
    const label = (h.textContent ?? "").trim();
    if (!label) continue;
    const level = Number(h.tagName.slice(1));
    const item: TocNode = { label, href: `${idMap.get(h.id) ?? 0}#${h.id}`, subitems: [] };
    while (stack[stack.length - 1]!.level >= level) stack.pop();
    stack[stack.length - 1]!.subitems.push(item);
    stack.push({ level, subitems: item.subitems! });
  }
  const prune = (items: TocNode[]): TocNode[] =>
    items.map(({ label, href, subitems }) => ({
      label,
      href,
      subitems: subitems && subitems.length ? prune(subitems) : undefined,
    }));
  const toc = prune(root);

  const urls: (string | undefined)[] = new Array(xhtml.length).fill(undefined);
  const sections: HtmlSection[] = xhtml.map((str, index) => ({
    id: String(index),
    cfi: fake.fromIndex(index),
    size: new TextEncoder().encode(str).length,
    linear: "yes",
    load: () => {
      if (urls[index] === undefined) {
        urls[index] = URL.createObjectURL(
          new Blob([str], { type: "application/xhtml+xml" }),
        );
      }
      return urls[index]!;
    },
    loadText: async () => str,
    createDocument: async () =>
      new DOMParser().parseFromString(str, "application/xhtml+xml"),
  }));

  const book = {
    metadata: { ...metadata, language },
    dir,
    toc,
    sections,
    splitTOCHref: (href: string): string[] => (href ? href.split("#") : []),
    getTOCFragment: (doc: Document, id: string): Element | null => doc.getElementById(id),
    resolveHref: (href: string): { index: number; anchor: (doc: Document) => Element | null } | null => {
      const [a, b] = href.split("#");
      if (a) {
        const index = Number(a);
        if (!Number.isInteger(index) || index < 0 || index >= sections.length) return null;
        return { index, anchor: (doc: Document) => (b ? doc.getElementById(b) : null) };
      }
      if (!b) return null;
      const index = idMap.get(b);
      if (index === undefined) return null;
      return { index, anchor: (doc: Document) => doc.getElementById(b) };
    },
    isExternal: (uri: string): boolean => isExternalUri(uri),
    getCover: async (): Promise<Blob | null> => null,
    destroy: () => {
      for (const url of urls) if (url) URL.revokeObjectURL(url);
    },
  };

  return book;
}

function detectEncoding(bytes: Uint8Array): string {
  return resolveSupportedEncoding(txtCharsetOf(bytes)!);
}

export async function makeHtmlBook(file: File): Promise<unknown> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const text = new TextDecoder(detectEncoding(bytes)).decode(bytes);
  const doc = new DOMParser().parseFromString(text, "text/html");
  const documentTitle = doc.title.trim();
  const language = doc.documentElement.lang.trim();
  const dirAttr = (
    doc.documentElement.getAttribute("dir") ||
    doc.body.getAttribute("dir") ||
    ""
  )
    .trim()
    .toLowerCase();
  const dir: "ltr" | "rtl" = dirAttr === "rtl" ? "rtl" : "ltr";

  const rawBody = doc.body.innerHTML;
  const basename = file.name.replace(/\.(?:html?|xhtml)$/i, "");
  return buildHtmlBook(
    rawBody,
    {
      title: documentTitle || basename,
      author: "",
      language,
      identifier: file.name,
    },
    dir,
  );
}