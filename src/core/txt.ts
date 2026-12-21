const CJK_NUMBER_DIGITS = "零〇一二两兩三四五六七八九十壹贰貳叁叄參肆伍陆陸柒捌玖拾0-9";
const CJK_NUMBER_UNITS = "百千万萬佰仟";
const CJK_NUMBER_CHARS = `${CJK_NUMBER_DIGITS}${CJK_NUMBER_UNITS}`;

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export interface TxtChapter {
  title: string;
  content: string;
  detected: boolean;
  isVolume: boolean;
}

export interface TxtSplitOptions {
  linesBetweenSegments?: number;
  fallbackParagraphsPerChapter?: number;
}

const CJK_VOLUME_HEADING = new RegExp(
  `第[ 　]*[${CJK_NUMBER_CHARS}][ 　${CJK_NUMBER_CHARS}]*(卷|本|册|冊|部)`,
);

function createChapterRegexps(language: string): RegExp[] {
  const chapterRegexps: RegExp[] = [];

  if (language !== "zh") {
    const chapterKeywords = ["Chapter", "Part", "Section", "Book", "Volume", "Act"];
    const prefaceKeywords = ["Prologue", "Epilogue", "Introduction", "Foreword", "Preface", "Afterword"];
    const numberPattern = String.raw`(?:\d+|(?:[IVXLCDM]{2,}|V|X|L|C|D|M)\b)`;
    const dotNumberPattern = String.raw`\.\d{1,4}`;
    const titlePattern = String.raw`[^\n]{0,50}`;
    const normalChapterPattern = chapterKeywords
      .map((k) => String.raw`${k}\s*(?:${numberPattern}|${dotNumberPattern})(?:[:.\-–—]?\s*${titlePattern})?`)
      .join("|");
    const prefacePattern = prefaceKeywords
      .map((k) => String.raw`${k}(?:[:.\-–—]?\s*${titlePattern})?`)
      .join("|");
    chapterRegexps.push(
      new RegExp(String.raw`(?:^|\n)(${normalChapterPattern}|${prefacePattern})(?=\s|$)`, "gi"),
    );
    chapterRegexps.push(
      new RegExp(String.raw`(?:^|\n)(\d+\.\d+(?:\.\d+)* ?[A-Z][^\n]{0,80}|\d+[A-Z][^\n]{0,80})`, "g"),
    );
    return chapterRegexps;
  }

  const cjkNumber = `第[ 　${CJK_NUMBER_DIGITS}][ 　${CJK_NUMBER_CHARS}]*`;
  const chapterUnit = String.raw`[章节節回讲講篇话話](?:[：:、 　\(\)0-9]*[^\n]{0,36})`;
  const volumeUnit = String.raw`[卷本册冊部封](?:[：:、 　\(\)][：:、 　\(\)0-9]*[^\n]{0,36})?`;
  const numberedHeading = String.raw`${cjkNumber}(?:${chapterUnit}|${volumeUnit})(?!\S)`;
  const prefaceHeading = String.raw`(?:楔子|前言|简介|引言|序言|序章|总论|概论|后记|番外篇|番外|外传)(?:[：: 　][^\n]{0,36})?(?!\S)`;
  const englishHeading = String.raw`chapter[\s.]*[0-9]+(?:[：:. 　]+[^\n]{0,50})?(?!\S)`;

  chapterRegexps.push(
    new RegExp(
      String.raw`(?:^|\n)\s*(` +
        [numberedHeading, prefaceHeading, englishHeading].join("|") +
        ")",
      "gui",
    ),
  );
  chapterRegexps.push(
    new RegExp(
      String.raw`(?:^|\n)\s*(` +
        [
          String.raw`[一二三四五六七八九十][零〇一二三四五六七八九十百千万]?[：:、 　][^\n]{0,36}(?=\n|$)`,
          String.raw`[0-9]+[^\n]{0,16}(?=\n|$)`,
        ].join("|") +
        ")",
      "gu",
    ),
  );
  return chapterRegexps;
}

const SCRIPT_LANG_CHARS =
  /[\p{Script=Hebrew}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
const countMatches = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;

function inferLangFromScript(text: string, lang: string): string {
  if ((lang && lang !== "en") || !SCRIPT_LANG_CHARS.test(text)) return lang;
  const latinWords = countMatches(text, /\p{Script=Latin}+/gu);
  if (countMatches(text, /\p{Script=Hebrew}+/gu) > latinWords) return "he";
  const cjkChars = countMatches(
    text,
    /[\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/gu,
  );
  if (cjkChars <= latinWords) return lang;
  if (/\p{Script=Hangul}/u.test(text)) return "ko";
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return "ja";
  return "zh";
}

const LANGUAGE_SAMPLE_MAX_CHARS = 32768;

const stripLanguageNoise = (text: string): string =>
  text
    .replace(/[a-z][a-z\d+.-]{0,31}:\/\/[^\s\u3000-\u303f\uff00-\uffef]+/gi, " ")
    .replace(/(^|[^\da-f])[\da-f]{16,}(?![\da-f])/gi, "$1 ")
    .replace(/\s+/g, " ");

export function detectTxtLanguage(content: string): string {
  const head = content.substring(0, LANGUAGE_SAMPLE_MAX_CHARS);
  const sample = stripLanguageNoise(head).substring(0, 1000);
  return inferLangFromScript(sample, "") || "en";
}

const createSegmentRegex = (linesBetweenSegments: number) =>
  new RegExp(`(?:\\r?\\n){${linesBetweenSegments},}|-{8,}\\r?\\n`);

function joinAroundUndefined(arr: (string | undefined)[]): string[] {
  return arr.reduce<string[]>((acc, curr, i, src) => {
    if (
      curr === undefined &&
      i > 0 &&
      i < src.length - 1 &&
      src[i - 1] !== undefined &&
      src[i + 1] !== undefined
    ) {
      acc[acc.length - 1] += src[i + 1]!;
      return acc;
    }
    if (curr !== undefined && (i === 0 || src[i - 1] !== undefined)) {
      acc.push(curr);
    }
    return acc;
  }, []);
}

function isGoodMatches(matches: string[], maxLength = 100000): boolean {
  const meaningfulParts = matches.filter((part) => part && part.trim().length > 0);
  if (meaningfulParts.length <= 1) return false;
  return !meaningfulParts.some((part) => part.length > maxLength);
}

const encodingFromBom = (bytes: Uint8Array): string | undefined => {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return "utf-8";
  return undefined;
};

function assertStrictUtf8Sample(sample: Uint8Array): void {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    decoder.decode(sample);
    return;
  } catch {
    const maxOffset = Math.min(3, sample.length - 1);
    for (let startOffset = 0; startOffset <= maxOffset; startOffset++) {
      for (let endOffset = 0; endOffset <= maxOffset; endOffset++) {
        if (startOffset === 0 && endOffset === 0) continue;
        const end = sample.length - endOffset;
        if (end - startOffset < 16) continue;
        try {
          decoder.decode(sample.subarray(startOffset, end));
          return;
        } catch {
          /* 继续尝试其他偏移 */
        }
      }
    }
    throw new Error("invalid utf-8 sample");
  }
}

function guessEncoding(head: Uint8Array): string {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const sampleSize = Math.min(head.length, 10000);
  let checked = 0;
  let invalid = 0;
  while (checked < sampleSize && invalid * 5 < sampleSize + 99) {
    try {
      decoder.decode(head.subarray(checked, checked + 100));
      checked += 100;
    } catch {
      invalid++;
      checked++;
    }
  }
  if (invalid * 5 < checked) return "utf-8";

  const sample = head.subarray(0, 1024);
  let highBytes = 0;
  for (const byte of sample) {
    if (byte >= 0x80) highBytes++;
  }
  if (highBytes > sample.length * 0.3) return "gbk";
  if (highBytes <= sample.length * 0.1) return "utf-8";

  for (let i = 1; i < sample.length; i++) {
    const lead = sample[i - 1]!;
    const trail = sample[i]!;
    if (
      ((lead >= 0x81 && lead <= 0x9f) || (lead >= 0xe0 && lead <= 0xfc)) &&
      ((trail >= 0x40 && trail <= 0x7e) || (trail >= 0x80 && trail <= 0xfc))
    ) {
      return "shift-jis";
    }
  }
  return "gb18030";
}

const ENCODING_HEAD_SAMPLE_BYTES = 64 * 1024;
const ENCODING_MID_SAMPLE_BYTES = 8192;

function txtCharsetOfFromBuffer(buffer: ArrayBuffer): string {
  return txtCharsetOf(new Uint8Array(buffer))!;
}

async function txtCharsetOfFromFile(blob: Blob): Promise<string> {
  const headSize = Math.min(blob.size, ENCODING_HEAD_SAMPLE_BYTES);
  const head = new Uint8Array(await blob.slice(0, headSize).arrayBuffer());
  const bom = encodingFromBom(head);
  if (bom) return bom;

  try {
    assertStrictUtf8Sample(head);
    if (blob.size > headSize * 2) {
      const start = Math.floor((blob.size - ENCODING_MID_SAMPLE_BYTES) / 2);
      const mid = await blob.slice(start, start + ENCODING_MID_SAMPLE_BYTES).arrayBuffer();
      assertStrictUtf8Sample(new Uint8Array(mid));
    }
    return "utf-8";
  } catch {
    return guessEncoding(head);
  }
}

export function txtCharsetOf(bytes: Uint8Array): string | null {
  const headSize = Math.min(bytes.length, ENCODING_HEAD_SAMPLE_BYTES);
  const head = bytes.subarray(0, headSize);
  const bom = encodingFromBom(head);
  if (bom) return bom;

  try {
    assertStrictUtf8Sample(head);
    if (bytes.length > headSize * 2) {
      const start = Math.floor((bytes.length - ENCODING_MID_SAMPLE_BYTES) / 2);
      assertStrictUtf8Sample(bytes.subarray(start, start + ENCODING_MID_SAMPLE_BYTES));
    }
    return "utf-8";
  } catch {
    return guessEncoding(head);
  }
}

function isEncodingSupported(encoding: string): boolean {
  try {
    new TextDecoder(encoding);
    return true;
  } catch {
    return false;
  }
}

export function resolveSupportedEncoding(detectedEncoding: string): string {
  const normalized = detectedEncoding.toLowerCase();
  const candidates = [
    normalized,
    ...(normalized === "gbk" ? ["gb18030", "gb2312"] : []),
    ...(normalized === "gb18030" ? ["gbk", "gb2312"] : []),
    ...(normalized === "shift-jis" ? ["shift_jis", "sjis"] : []),
    ...(normalized === "utf-16" ? ["utf-16le", "utf-16be"] : []),
    "utf-8",
  ];
  for (const encoding of candidates) {
    if (isEncodingSupported(encoding)) return encoding;
  }
  return "utf-8";
}

function formatSegment(segment: string): string {
  segment = escapeHtml(segment);
  return segment
    .replace(/-{8,}|_{8,}/g, "\n")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line)
    .join("</p><p>");
}

function matchHeadings(segment: string, language: string): {
  trimmedSegment: string;
  matches: string[];
} {
  let sanitizedSegment = segment;
  let previousSegment: string;
  do {
    previousSegment = sanitizedSegment;
    sanitizedSegment = sanitizedSegment.replace(/<!--.*?-->/gs, "");
  } while (sanitizedSegment !== previousSegment);
  const trimmedSegment = sanitizedSegment.trim();
  if (!trimmedSegment) return { trimmedSegment, matches: [] };

  for (const chapterRegex of createChapterRegexps(language)) {
    const tryMatches = trimmedSegment.split(chapterRegex);
    if (isGoodMatches(tryMatches)) {
      return { trimmedSegment, matches: joinAroundUndefined(tryMatches) };
    }
  }
  return { trimmedSegment, matches: [] };
}

function extractChaptersFromSegment(
  segment: string,
  language: string,
  fallbackParagraphsPerChapter: number,
  chapterOffset: number,
): TxtChapter[] {
  const { trimmedSegment, matches } = matchHeadings(segment, language);
  if (!trimmedSegment) return [];

    if (matches.length === 0 && fallbackParagraphsPerChapter > 0) {
      const chapters: TxtChapter[] = [];
      const paragraphs = trimmedSegment.split(/\n+/);
      const totalParagraphs = paragraphs.length;
      for (let i = 0; i < totalParagraphs; i += fallbackParagraphsPerChapter) {
        const chunks = paragraphs.slice(i, i + fallbackParagraphsPerChapter);
        const formattedSegment = formatSegment(chunks.join("\n"));
        const title = `${chapterOffset + chapters.length + 1}`;
        chapters.push({
          title,
          content: `<p>${formattedSegment}</p>`,
          detected: false,
          isVolume: false,
        });
      }
      return chapters;
    }

    const segmentChapters: TxtChapter[] = [];
    for (let j = 1; j < matches.length; j += 2) {
      const title = matches[j]?.trim() || "";
      const content = matches[j + 1]?.trim() || "";

      const isVolume = language === "zh"
        ? CJK_VOLUME_HEADING.test(title)
        : /\b(Part|Volume|Book)\b/i.test(title);

      const headTitle = isVolume ? `<h1>${title}</h1>` : `<h2>${title}</h2>`;
      segmentChapters.push({
        title: escapeHtml(title),
        content: `${headTitle}<p>${formatSegment(content)}</p>`,
        detected: true,
        isVolume,
      });
    }

    if (matches[0] && matches[0].trim()) {
      const initialContent = matches[0].trim();
      const firstLine = initialContent.split("\n", 1)[0]!.trim();
      const segmentTitle =
        (firstLine.length > 16 ? initialContent.split(/[\n\s\p{P}]/u, 1)[0]!.trim() : firstLine) ||
        initialContent.slice(0, 16);
      segmentChapters.unshift({
        title: escapeHtml(segmentTitle),
        content: `<h3></h3><p>${formatSegment(initialContent)}</p>`,
        detected: false,
        isVolume: false,
      });
    }

    return segmentChapters;
}

function appendSegmentChapters(chapters: TxtChapter[], segmentChapters: TxtChapter[]): void {
  for (const chapter of segmentChapters) {
    const previous = chapters[chapters.length - 1];
    if (!chapter.detected && previous?.detected) {
      previous.content += chapter.content.replace(/^<h[1-6][^>]*>[\s\S]*?<\/h[1-6]>/, "");
    } else {
      chapters.push(chapter);
    }
  }
}

export function splitTxtIntoChapters(
  text: string,
  options: TxtSplitOptions = {},
  language = "zh",
): TxtChapter[] {
  const linesBetweenSegments = options.linesBetweenSegments ?? 8;
  const fallbackParagraphsPerChapter = options.fallbackParagraphsPerChapter ?? 100;
  const segmentRegex = createSegmentRegex(linesBetweenSegments);
  const chapters: TxtChapter[] = [];
  for (const segment of text.split(segmentRegex)) {
    const segmentChapters = extractChaptersFromSegment(
      segment,
      language,
      fallbackParagraphsPerChapter,
      chapters.length,
    );
    appendSegmentChapters(chapters, segmentChapters);
  }
  return chapters;
}

export function probeTxtChapterCount(
  text: string,
  options: TxtSplitOptions = {},
  language = "zh",
): number {
  const linesBetweenSegments = options.linesBetweenSegments ?? 8;
  const fallbackParagraphsPerChapter = options.fallbackParagraphsPerChapter ?? 100;
  const segments = text.split(createSegmentRegex(linesBetweenSegments));
  let count = 0;
  for (const segment of segments) {
    const { trimmedSegment, matches } = matchHeadings(segment, language);
    if (!trimmedSegment) continue;
    if (matches.length === 0 && fallbackParagraphsPerChapter > 0) {
      count += Math.ceil(trimmedSegment.split(/\n+/).length / fallbackParagraphsPerChapter);
    } else {
      count += Math.floor(matches.length / 2);
      if (matches[0] && matches[0].trim()) count++;
    }
    if (count > 1) return count;
  }
  return count;
}

const escapeXml = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

const LARGE_TXT_THRESHOLD_BYTES = 8 * 1024 * 1024;
const HEADER_TEXT_MAX_BYTES = 128 * 1024;

const zipWriteOptions = {
  lastAccessDate: new Date(0),
  lastModDate: new Date(0),
};

async function createEpub(chapters: TxtChapter[], metadata: { bookTitle: string; author: string; language: string; identifier: string }): Promise<Blob> {
  const { configure } = await import("@zip.js/zip.js");
  configure({ useWebWorkers: false, useCompressionStream: false });
  const { BlobWriter, TextReader, Uint8ArrayReader, ZipWriter } = await import("@zip.js/zip.js");
  const { bookTitle, author, language, identifier } = metadata;

  const zipWriter = new ZipWriter(new BlobWriter("application/epub+zip"), {
    extendedTimestamp: false,
  });
  await zipWriter.add("mimetype", new TextReader("application/epub+zip"), zipWriteOptions);

  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
    <container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0">
      <rootfiles>
        <rootfile full-path="content.opf" media-type="application/oebps-package+xml"/>
      </rootfiles>
    </container>`.trim();

  await zipWriter.add("META-INF/container.xml", new TextReader(containerXml), zipWriteOptions);

  let isNested = false;
  let navPoints = ``;
  for (let i = 0; i < chapters.length; i++) {
    const id = `chapter${i + 1}`;
    const playOrder = i + 1;
    if (chapters[i]!.isVolume && isNested) {
      navPoints += `</navPoint>\n`;
      isNested = !isNested;
    }
    navPoints +=
      `<navPoint id="navPoint-${id}" playOrder="${playOrder}">\n` +
      `<navLabel><text>${chapters[i]!.title}</text></navLabel>\n` +
      `<content src="./OEBPS/${id}.xhtml" />\n`;
    if (chapters[i]!.isVolume && !isNested) {
      isNested = !isNested;
    } else {
      navPoints += `</navPoint>\n`;
    }
  }
  if (isNested) {
    navPoints += `</navPoint>`;
  }

  const tocNcx = `<?xml version="1.0" encoding="UTF-8"?>
    <ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
      <head>
        <meta name="dtb:uid" content="book-id" />
        <meta name="dtb:depth" content="1" />
        <meta name="dtb:totalPageCount" content="0" />
        <meta name="dtb:maxPageNumber" content="0" />
      </head>
      <docTitle>
        <text>${escapeXml(bookTitle)}</text>
      </docTitle>
      <docAuthor>
        <text>${escapeXml(author)}</text>
      </docAuthor>
      <navMap>
        ${navPoints}
      </navMap>
    </ncx>`.trim();

  await zipWriter.add("toc.ncx", new TextReader(tocNcx), zipWriteOptions);

  const manifest = chapters
    .map(
      (_, index) => `
      <item id="chap${index + 1}" href="OEBPS/chapter${index + 1}.xhtml" media-type="application/xhtml+xml"/>
    `,
    )
    .join("\n")
    .trim();

  const spine = chapters
    .map(
      (_, index) => `
      <itemref idref="chap${index + 1}"/>`,
    )
    .join("\n")
    .trim();

  const css = `
      body { line-height: 1.6; font-size: 1em; font-family: 'Arial', sans-serif; text-align: justify; }
      p { text-indent: 2em; margin: 0; }
    `;

  await zipWriter.add("style.css", new TextReader(css), zipWriteOptions);

  const encoder = new TextEncoder();
  let lastYield = performance.now();
  for (let i = 0; i < chapters.length; i++) {
    const chapter = chapters[i]!;
    const lang = language;
    const body = chapter.content;
    chapter.content = "";
    const chapterContent = `<?xml version="1.0" encoding="UTF-8"?>
        <!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd">
        <html xmlns="http://www.w3.org/1999/xhtml" lang="${lang}" xml:lang="${lang}">
          <head>
            <title>${chapter.title}</title>
            <link rel="stylesheet" type="text/css" href="../style.css"/>
          </head>
          <body>${body}</body>
        </html>`.trim();

    const now = performance.now();
    const useBlob = chapterContent.length > 64 * 1024 || now - lastYield >= 8;
    if (useBlob) lastYield = now;
    await zipWriter.add(
      `OEBPS/chapter${i + 1}.xhtml`,
      useBlob
        ? new TextReader(chapterContent)
        : new Uint8ArrayReader(encoder.encode(chapterContent)),
      zipWriteOptions,
    );
  }

  const tocManifest = `<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>`;
  const styleManifest = `<item id="css" href="style.css" media-type="text/css"/>`;

  const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
      <package xmlns="http://www.idpf.org/2007/opf" unique-identifier="book-id" version="2.0">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:title>${escapeXml(bookTitle)}</dc:title>
          <dc:language>${language}</dc:language>
          <dc:creator>${escapeXml(author)}</dc:creator>
          <dc:identifier id="book-id">${identifier}</dc:identifier>
        </metadata>
        <manifest>
          ${manifest}
          ${tocManifest}
          ${styleManifest}
        </manifest>
        <spine toc="ncx">
          ${spine}
        </spine>
      </package>`.trim();

  await zipWriter.add("content.opf", new TextReader(contentOpf), zipWriteOptions);

  return await zipWriter.close();
}

async function* iterateSegmentsFromFile(
  file: Blob,
  encoding: string,
  linesBetweenSegments: number,
): AsyncGenerator<string> {
  const reader = file.stream().getReader();
  const decoder = new TextDecoder(encoding);
  const segmentRegex = createSegmentRegex(linesBetweenSegments);
  const overlap = Math.max(2 * linesBetweenSegments, 10) - 1;
  let tail = "";
  let pending = "";
  let completed = false;

  try {
    while (!completed) {
      const { value, done } = await reader.read();
      completed = done;
      const chunk = decoder.decode(value, { stream: !done });
      pending += chunk;
      if (!segmentRegex.test(chunk) && !segmentRegex.test(tail + chunk.slice(0, overlap))) {
        tail = (tail + chunk).slice(-overlap);
        continue;
      }
      const segments = pending.split(segmentRegex);
      pending = segments.pop()!;
      tail = pending.slice(-overlap);
      for (const segment of segments) yield segment;
    }
    if (pending) yield pending;
  } finally {
    if (!completed) {
      try {
        await reader.cancel();
      } catch {
        /* 取消读取失败时忽略 */
      }
    }
    reader.releaseLock();
  }
}

async function extractChaptersFromFileBySegments(
  file: Blob,
  encoding: string,
  language: string,
  option: Required<TxtSplitOptions>,
): Promise<TxtChapter[]> {
  const chapters: TxtChapter[] = [];
  for await (const segment of iterateSegmentsFromFile(file, encoding, option.linesBetweenSegments)) {
    const segmentChapters = extractChaptersFromSegment(
      segment,
      language,
      option.fallbackParagraphsPerChapter,
      chapters.length,
    );
    appendSegmentChapters(chapters, segmentChapters);
  }
  return chapters;
}

async function probeChapterCountFromFileBySegments(
  file: Blob,
  encoding: string,
  language: string,
  option: Required<TxtSplitOptions>,
): Promise<number> {
  let chapterCount = 0;
  for await (const segment of iterateSegmentsFromFile(file, encoding, option.linesBetweenSegments)) {
    const { trimmedSegment, matches } = matchHeadings(segment, language);
    if (!trimmedSegment) continue;
    if (matches.length === 0 && option.fallbackParagraphsPerChapter > 0) {
      chapterCount += Math.ceil(
        trimmedSegment.split(/\n+/).length / option.fallbackParagraphsPerChapter,
      );
    } else {
      chapterCount += Math.floor(matches.length / 2);
      if (matches[0] && matches[0].trim()) chapterCount++;
    }
    if (chapterCount > 1) return chapterCount;
  }
  return chapterCount;
}

async function readHeaderTextFromFile(blob: Blob, encoding: string): Promise<string> {
  const header = await blob.slice(0, Math.min(blob.size, HEADER_TEXT_MAX_BYTES)).arrayBuffer();
  return new TextDecoder(encoding).decode(header).slice(0, LANGUAGE_SAMPLE_MAX_CHARS).trim();
}

export async function makeTxtEpubFile(blob: Blob, name: string): Promise<File> {
  const bookTitle = name.replace(/\.[^.]+$/, "");
  let bookLanguage = "zh";

  let chapters: TxtChapter[] = [];

  try {
    let text: string | undefined;
    let encoding: string;
    if (blob.size <= LARGE_TXT_THRESHOLD_BYTES) {
      const buffer = await blob.arrayBuffer();
      encoding = resolveSupportedEncoding(txtCharsetOfFromBuffer(buffer));
      text = new TextDecoder(encoding).decode(buffer).trim();
    } else {
      encoding = resolveSupportedEncoding(await txtCharsetOfFromFile(blob));
    }

    const header = text ?? (await readHeaderTextFromFile(blob, encoding));
    const language = detectTxtLanguage(header);
    bookLanguage = language;

    const extract = (linesBetweenSegments: number) => {
      const option = { linesBetweenSegments, fallbackParagraphsPerChapter: 100 };
      return text === undefined
        ? extractChaptersFromFileBySegments(blob, encoding, language, option)
        : Promise.resolve(splitTxtIntoChapters(text, option, language));
    };

    chapters = await extract(8);
    if (chapters.length === 1) {
      const probeOption = { linesBetweenSegments: 7, fallbackParagraphsPerChapter: 100 };
      const count =
        text === undefined
          ? await probeChapterCountFromFileBySegments(blob, encoding, language, probeOption)
          : probeTxtChapterCount(text, probeOption, language);
      chapters = await extract(count > 1 ? 7 : 6);
    }
  } catch {
    /* 读取失败时回退到空书籍 */
  }

  if (!chapters.length) {
    chapters = [
      {
        title: escapeHtml(bookTitle),
        content: `<h2>${escapeHtml(bookTitle)}</h2><p></p>`,
        detected: true,
        isVolume: false,
      },
    ];
  }

  const epubBlob = await createEpub(chapters, {
    bookTitle,
    author: "",
    language: bookLanguage,
    identifier: `urn:uuid:${simpleUuid(blob.size + ":" + bookTitle)}`,
  });

  return new File([epubBlob], `${bookTitle}.epub`, { type: "application/epub+zip" });
}

function simpleUuid(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const hex = hash.toString(16).padStart(8, "0");
  return `${hex}-0000-4000-8000-${hex}00000000`;
}