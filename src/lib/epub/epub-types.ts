/**
 * Narrow structural types for the slice of epub.js this app touches.
 *
 * Why not import epubjs' own types? They are wrong in three places that matter
 * here (`rendition.display` resolves a Section, `currentLocation` returns a
 * Location object rather than a DisplayedLocation, `getContents` returns an
 * array), and importing the package for types would defeat the lazy load.
 * These types describe the runtime we actually call; keep them in sync with
 * epubjs@0.3.93 if the dependency ever moves.
 *
 * Nothing here is a public contract. The public boundary is
 * `src/lib/contracts/index.ts`.
 */

export interface EpubContents {
  document: Document;
  window: Window;
  /** epub.js Contents is an EventEmitter; `linkClicked` marks a user turn. */
  on?(event: string, listener: (...args: unknown[]) => void): void;
  off?(event: string, listener: (...args: unknown[]) => void): void;
  /** Available on epub.js Contents; used to rebuild an old bookmark range. */
  cfiFromRange?(range: Range, ignoreClass?: string): string;
  /** Resolve a point CFI inside this section's document, when it is loaded. */
  range?(cfi: string, ignoreClass?: string): Range | undefined;
}

export interface EpubNavItem {
  id?: string;
  href: string;
  label: string;
  subitems?: EpubNavItem[];
}

export interface EpubNavigation {
  toc: EpubNavItem[];
}

export interface EpubDisplayedLocation {
  /** Spine index of the section. */
  index: number;
  /** Spine href, relative to the OPF, usually without a fragment. */
  href: string;
  cfi: string;
  /** 0–1, present only after generated locations are loaded. */
  percentage?: number;
  displayed?: { page: number; total: number };
}

export interface EpubLocation {
  start: EpubDisplayedLocation;
  end: EpubDisplayedLocation;
  atStart?: boolean;
  atEnd?: boolean;
}

export interface EpubSection {
  index: number;
  href: string;
  cfiBase: string;
  document?: Document;
  contents?: Element;
  load(request?: (path: string) => Promise<unknown>): Promise<Element | Document | string>;
}

export interface EpubSpine {
  get(target?: string | number): EpubSection | null;
}

export interface EpubLocations {
  /** Resolves with the generated CFI list; the result itself is not needed. */
  generate(chars: number): Promise<unknown>;
  load(serialized: string): unknown;
  save(): string;
  percentageFromCfi(cfi: string): number | null;
  /** Index of the nearest location break, or -1 before generation completes. */
  locationFromCfi(cfi: string): number;
  /** CFI at a zero-based location break, or -1 when out of range. */
  cfiFromLocation(index: number): string | number;
  length(): number;
}

export type EpubThemeRules = Record<string, Record<string, string>>;

export type EpubRenditionListener = (payload: unknown, contents?: unknown) => void;

export interface EpubRendition {
  display(target?: string | number): Promise<unknown>;
  next(): Promise<void>;
  prev(): Promise<void>;
  destroy(): void;
  on(event: string, listener: EpubRenditionListener): void;
  off(event: string, listener?: EpubRenditionListener): void;
  getContents(): EpubContents[];
  getRange(cfi: string, ignoreClass?: string): Range | undefined;
  currentLocation(): EpubLocation | Promise<EpubLocation> | null;
  /** Set by epub.js each time it reports a location. */
  location?: EpubLocation;
  annotations: {
    highlight(
      cfiRange: string,
      data?: unknown,
      cb?: unknown,
      className?: string,
      styles?: Record<string, string>,
    ): unknown;
    underline(
      cfiRange: string,
      data?: unknown,
      cb?: unknown,
      className?: string,
      styles?: Record<string, string>,
    ): unknown;
    remove(cfiRange: string, type?: string): void;
  };
  hooks: {
    content: {
      register(fn: (contents: EpubContents) => void | Promise<void>): void;
    };
  };
  themes: {
    default(rules: EpubThemeRules): void;
  };
  resize(width: number, height: number, epubcfi?: string): void;
}

export interface EpubBook {
  /** Resolves when epub.js finishes preparing the archive; never rejects. */
  opened: Promise<unknown>;
  /**
   * The only place archive/OPF errors surface. `book.opened` never rejects,
   * so readiness and opening must be handled separately.
   */
  open(input: ArrayBuffer): Promise<unknown>;
  loaded: { navigation: Promise<EpubNavigation> };
  spine: EpubSpine;
  locations: EpubLocations;
  renderTo(
    element: Element,
    options: {
      flow: string;
      width: string;
      height: string;
      spread: string;
    },
  ): EpubRendition;
  load(path: string): Promise<unknown>;
  destroy(): void;
}

/**
 * The default export of `epubjs`: a factory, not a class.
 *
 * `replacements: 'none'` is what ingest passes so `open()` does not mint blob
 * URLs for a rendition nobody will render; the reader calls it bare.
 */
export type EpubFactory = (options?: { replacements?: 'none' | 'base64' }) => EpubBook;
