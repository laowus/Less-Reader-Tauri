declare module 'foliate-js/view.js' {
  export function makeBook(file: File | Blob | string): Promise<FoliateBook>

  export type BookLike = {
    sections?: unknown[]
    [key: string]: unknown
  }

  export interface RelocateDetail {
    cfi?: string
    fraction?: number
    reason?: string
    index?: number
    label?: string
    tocItem?: { label?: string; href?: string; id?: number }
    pageItem?: { label?: string }
    section?: { current: number; total: number }
    location?: { current: number; next: number; total: number }
    time?: { section: number; total: number }
    range?: Range
  }

  export interface BookMetadata {
    title?: string | Record<string, string>
    author?: string | Record<string, string>
    language?: string
  }

  export interface BookTOCItem {
    label?: string
    href?: string
    subitems?: BookTOCItem[]
  }

  export interface FoliateSection {
    id?: unknown
    createDocument?: () => Promise<Document>
    loadText?: () => Promise<string>
    [key: string]: unknown
  }

  export interface FoliateBook {
    dir?: 'ltr' | 'rtl'
    toc?: BookTOCItem[]
    metadata?: BookMetadata
    rendition?: { layout?: string; [key: string]: unknown }
    sections: FoliateSection[]
    getCover?: () => Promise<Blob | undefined> | Blob | undefined | null
  }

  export interface FoliateRenderer {
    setAttribute(name: string, value: string): void
    setStyles?(css: string): void
    next(distance?: number): Promise<void>
    prev(distance?: number): Promise<void>
    getContents(): { doc: Document; index: number }[]
    goTo?(target: { index: number; anchor?: (doc: Document) => unknown }): Promise<void>
    scrollToAnchor?(anchor: unknown, select?: boolean): Promise<void>
  }

  export class View extends HTMLElement {
    readonly book?: FoliateBook
    readonly renderer?: FoliateRenderer
    isFixedLayout?: boolean
    open(book: File | Blob | string | BookLike): Promise<void>
    close(): void
    init(opts?: { lastLocation?: unknown; showTextStart?: boolean }): Promise<void>
    next(distance?: number): Promise<void>
    prev(distance?: number): Promise<void>
    goLeft(): Promise<void>
    goRight(): Promise<void>
    goTo(target: unknown): Promise<void>
    resolveNavigation?(target: unknown): { index?: number; anchor?: unknown } | null | undefined
    goToFraction(fraction: number): Promise<void>
    getSectionFractions(): number[]
  }
}

declare module 'foliate-js/epubcfi.js' {
  export function fromRange(range: Range): string
  export const fake: {
    fromIndex(index: number): string
    toIndex(parts: { index: number }[]): number
  }
}

declare module 'foliate-js/overlayer.js' {
  export class Overlayer {
    static highlight(rects: DOMRect[], options?: { color?: string; [key: string]: unknown }): Element
    static outline(rects: DOMRect[], options?: { color?: string; [key: string]: unknown }): Element
    static underline(rects: DOMRect[], options?: { color?: string; [key: string]: unknown }): Element
    static squiggly(rects: DOMRect[], options?: { color?: string; [key: string]: unknown }): Element
  }
}

interface IntlSegmentData {
  segment: string
  index: number
  input: string
}

interface IntlSegmenterInstance {
  segment(input: string): Iterable<IntlSegmentData>
}

interface IntlSegmenterConstructor {
  new (locales?: string | string[], options?: { granularity: 'sentence' | 'word' | 'grapheme' }): IntlSegmenterInstance
}