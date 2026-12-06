/**
 * Cover pipeline contracts.
 *
 * Everything the shelf, the editor and the four cover sources share lives
 * here. The output is always a 2:3 raster: sources differ, the normalizer does
 * not. Keep this file free of browser APIs so Astro can import it at build
 * time.
 */

export type CoverRotation = 0 | 90 | 180 | 270;
export type CoverSourceKind = 'upload' | 'url' | 'openlibrary' | 'pdf-page' | 'generated';

export interface CoverTransform {
  /** Clockwise rotation applied before cover-fitting. */
  rotation: CoverRotation;
  /** 1 = cover-fit. Editor range 1–4. */
  zoom: number;
  /** Pan in fractions of the target size, applied after fitting. Editor range -1–1. */
  offsetX: number;
  offsetY: number;
}

export interface CoverAdjustments {
  brightness: number; // -100..100, 0 = identity
  contrast: number; // -100..100
  saturation: number; // -100..100
  highlights: number; // -100..100, negative recovers highlights
  shadows: number; // -100..100, positive lifts shadows
  sharpen: number; // 0..100
  vignette: number; // 0..100
}

export const COVER_WIDTH = 600;
export const COVER_HEIGHT = 900;
export const COVER_MIME = 'image/webp';
export const COVER_QUALITY = 0.86;
export const MAX_COVER_SOURCE_BYTES = 12 * 1024 * 1024;
export const MAX_COVER_SOURCE_PIXELS = 24_000_000;
export const MAX_COVER_SOURCE_SIDE = 12_000;
export const MIN_RECOMMENDED_COVER_WIDTH = 400;
export const MIN_RECOMMENDED_COVER_HEIGHT = 600;

export const DEFAULT_COVER_TRANSFORM: CoverTransform = {
  rotation: 0,
  zoom: 1,
  offsetX: 0,
  offsetY: 0,
};

export const DEFAULT_COVER_ADJUSTMENTS: CoverAdjustments = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  highlights: 0,
  shadows: 0,
  sharpen: 0,
  vignette: 0,
};

export type CoverWarning = 'low-resolution' | 'very-wide' | 'very-tall';

export interface CoverImageInfo {
  width: number;
  height: number;
  type: string;
  bytes: number;
}

export interface CoverRenderResult {
  blob: Blob;
  width: number;
  height: number;
  type: string;
}

export interface CoverCandidate {
  /** Stable within a search: the Open Library cover id. */
  id: string;
  title: string;
  author: string;
  year?: number;
  coverUrl: string;
  source: 'openlibrary';
}

export interface GeneratedCoverOptions {
  title: string;
  author: string;
  kind: 'epub' | 'pdf';
  /** Increment to shuffle the palette/layout. Default 0. */
  seed?: number;
}

export interface CoverDrawOptions {
  blob: Blob;
  transform?: CoverTransform;
  adjustments?: CoverAdjustments;
  signal?: AbortSignal;
}
