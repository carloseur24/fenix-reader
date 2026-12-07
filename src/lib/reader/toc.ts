/**
 * The shape every reader's contents adapter produces.
 *
 * Presentation code imports this, never a format module. A format fills the
 * fields it can target; the drawer only needs `id`, `label`, `depth` and the
 * active id.
 *
 * No browser APIs: safe to import during the static build.
 */
export interface ReaderTocEntry {
  /** Stable key for React and active matching. */
  id: string;
  label: string;
  depth: number;
  /** EPUB destination. */
  href?: string;
  /** EPUB spine destination when an href cannot be resolved. */
  spineIndex?: number | null;
  /** PDF destination, 1-based. */
  page?: number;
}
