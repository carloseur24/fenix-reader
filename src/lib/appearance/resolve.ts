/**
 * Pure appearance helpers: validate, clamp and merge.
 *
 * Storage is untrusted input — a row can be older, hand-edited or written by a
 * different build. Every path that reads it goes through `normalizeAppearance`,
 * so the panel and the reader never receive an out-of-range size or a font id
 * that no longer exists.
 *
 * No browser APIs at module scope: this module is safe to import during the
 * static build.
 */
import {
  DEFAULT_APPEARANCE,
  FONTS,
  type Appearance,
  type FontId,
} from '../contracts';

export const SIZE_MIN = 16;
export const SIZE_MAX = 26;
export const LINE_HEIGHT_MIN = 1.4;
export const LINE_HEIGHT_MAX = 1.9;

const FONT_IDS = new Set<string>(FONTS.map((font) => font.id));
const MARGINS = new Set<string>(['narrow', 'medium', 'wide']);

/**
 * Below this width a fresh reader starts on `narrow`, so a phone does not spend
 * 10 % of a 390 px stage on margins. This is only the *default* resolution:
 * `DEFAULT_APPEARANCE` itself stays `medium`, and any stored global or per-book
 * row (the user's explicit choice) wins before this function is consulted.
 */
export const PHONE_MARGIN_BREAKPOINT = 700;

/**
 * The appearance to use when neither a per-book override nor a global row
 * exists. Browser-only: during the static build there is no window, so the
 * built default is `medium` like the frozen contract.
 */
export function defaultAppearanceForViewport(viewportWidth?: number): Appearance {
  const appearance: Appearance = { ...DEFAULT_APPEARANCE };
  const width =
    typeof viewportWidth === 'number'
      ? viewportWidth
      : typeof window !== 'undefined' && Number.isFinite(window.innerWidth)
        ? window.innerWidth
        : null;
  if (width !== null && width > 0 && width < PHONE_MARGIN_BREAKPOINT) {
    appearance.margin = 'narrow';
  }
  return appearance;
}

/** 16–26 px, whole pixels. */
export function clampSize(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_APPEARANCE.size;
  return Math.min(SIZE_MAX, Math.max(SIZE_MIN, Math.round(value)));
}

/** 1.4–1.9, one decimal (the slider step). */
export function clampLineHeight(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_APPEARANCE.lineHeight;
  const clamped = Math.min(LINE_HEIGHT_MAX, Math.max(LINE_HEIGHT_MIN, value));
  return Math.round(clamped * 10) / 10;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Coerce anything into a valid Appearance. Missing or invalid fields fall back
 * to DEFAULT_APPEARANCE field by field, so one bad value does not discard the
 * user's other choices.
 */
export function normalizeAppearance(value: unknown): Appearance {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ...DEFAULT_APPEARANCE };
  }
  const input = value as Record<string, unknown>;

  const font =
    typeof input.font === 'string' && FONT_IDS.has(input.font)
      ? (input.font as FontId)
      : DEFAULT_APPEARANCE.font;

  const rawSize = toFiniteNumber(input.size);
  const size = rawSize === null ? DEFAULT_APPEARANCE.size : clampSize(rawSize);

  const rawLineHeight = toFiniteNumber(input.lineHeight);
  const lineHeight =
    rawLineHeight === null ? DEFAULT_APPEARANCE.lineHeight : clampLineHeight(rawLineHeight);

  const margin =
    typeof input.margin === 'string' && MARGINS.has(input.margin)
      ? (input.margin as Appearance['margin'])
      : DEFAULT_APPEARANCE.margin;

  const justify = typeof input.justify === 'boolean' ? input.justify : DEFAULT_APPEARANCE.justify;

  return { font, size, lineHeight, margin, justify };
}

/** Shallow patch followed by the same validation used on stored rows. */
export function withAppearancePatch(
  current: Appearance,
  patch: Partial<Appearance>,
): Appearance {
  return normalizeAppearance({ ...current, ...patch });
}

/** True when two appearances would produce identical styling. */
export function appearancesEqual(a: Appearance, b: Appearance): boolean {
  return (
    a.font === b.font &&
    a.size === b.size &&
    a.lineHeight === b.lineHeight &&
    a.margin === b.margin &&
    a.justify === b.justify
  );
}
