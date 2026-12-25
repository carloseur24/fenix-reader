/**
 * Shareable reading-progress card (MVH).
 *
 * Builds a localized snapshot from the local habit summary and paints a
 * 1080 × 1920 story card on a 2D canvas. Nothing leaves the device until the
 * reader explicitly shares or downloads the generated PNG.
 *
 * Localization is data, not DOM: `buildMvhSharePack` is pure and takes the
 * locale + site URL, so every string on the card and in the caption can be
 * tested without a browser.
 */
import { translate } from '../../i18n/t';
import type { Locale, MessageKey } from '../../i18n/types';
import type { MvhSummary } from './types';

export const MVH_SHARE_WIDTH = 1080;
export const MVH_SHARE_HEIGHT = 1920;
export const MVH_SHARE_MIME = 'image/png';
export const DEFAULT_MVH_SHARE_SITE_URL = 'https://fenix-reader.sonderbox.cloud/';

/** Night-ground palette from the brand contract; gold is a fill/rule color. */
export const MVH_SHARE_COLORS = {
  ground: '#040B1A',
  surface: '#071836',
  rule: '#1D2A42',
  ink: '#E8EDF5',
  inkSoft: '#9AA7BE',
  gold: '#D9B15F',
  goldText: '#E8C878',
} as const;

const SANS =
  '"IBM Plex Sans", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const MONO =
  '"IBM Plex Mono", ui-monospace, "SFMono-Regular", "Cascadia Mono", Menlo, monospace';

const MARGIN_X = 96;
const CONTENT_WIDTH = MVH_SHARE_WIDTH - MARGIN_X * 2;

export interface MvhShareCardModel {
  readonly locale: Locale;
  readonly dayKey: string;
  readonly dateLabel: string;
  readonly pages: string;
  readonly target: string;
  readonly floor: string;
  readonly remainingFloor: string;
  readonly pagesValue: number;
  readonly targetValue: number;
  readonly progressRatio: number;
  readonly floorRatio: number;
  readonly floorMet: boolean;
  readonly targetMet: boolean;
  readonly streak: number;
  readonly kicker: string;
  readonly metricLabel: string;
  readonly floorLine: string;
  readonly goalLine: string;
  readonly chainLabel: string;
  readonly chainLine: string;
  readonly bestLine: string | null;
  readonly tagline: string;
  readonly description: string;
  readonly cta: string;
  readonly siteHost: string;
  readonly siteUrl: string;
}

export interface MvhSharePack {
  readonly model: MvhShareCardModel;
  readonly title: string;
  readonly caption: string;
  readonly filename: string;
}

export interface MvhShareBuildOptions {
  readonly locale: Locale;
  /** Override only for tests or an explicit site origin. */
  readonly siteUrl?: string;
}

function englishOrSpanish(locale: Locale): string {
  return locale === 'es' ? 'es' : 'en-US';
}

function clampRatio(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function normalizeSiteUrl(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_MVH_SHARE_SITE_URL;
  const trimmed = raw.trim();
  if (!trimmed) return DEFAULT_MVH_SHARE_SITE_URL;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return DEFAULT_MVH_SHARE_SITE_URL;
    }
    return url.href;
  } catch {
    return DEFAULT_MVH_SHARE_SITE_URL;
  }
}

/**
 * Resolve the public site URL used on the card and in the caption. Reads the
 * build-time `PUBLIC_SITE_URL` when present and falls back to the production
 * origin; an explicit argument wins (used by tests).
 */
export function resolveMvhShareSiteUrl(explicit?: string): string {
  if (explicit !== undefined) return normalizeSiteUrl(explicit);
  const env = (import.meta as ImportMeta & {
    env?: { PUBLIC_SITE_URL?: string };
  }).env;
  return normalizeSiteUrl(env?.PUBLIC_SITE_URL);
}

function formatNumber(value: number, locale: Locale): string {
  try {
    return new Intl.NumberFormat(englishOrSpanish(locale)).format(value);
  } catch {
    return String(value);
  }
}

function parseDayKey(dayKey: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(year, month - 1, day, 12);
  if (
    check.getFullYear() !== year ||
    check.getMonth() !== month - 1 ||
    check.getDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

function formatDateLabel(dayKey: string, locale: Locale): string {
  const parts = parseDayKey(dayKey);
  if (!parts) return dayKey;
  try {
    const tag = englishOrSpanish(locale);
    const date = new Date(parts.year, parts.month - 1, parts.day, 12);
    const label = new Intl.DateTimeFormat(tag, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }).format(date);
    return label.charAt(0).toLocaleUpperCase(tag) + label.slice(1);
  } catch {
    return dayKey;
  }
}

function oneOrMany(count: number, one: MessageKey, many: MessageKey): MessageKey {
  return count === 1 ? one : many;
}

/**
 * Build every localized artifact needed to preview, paint, caption and share
 * the progress card from the local summary.
 */
export function buildMvhSharePack(
  summary: MvhSummary,
  options: MvhShareBuildOptions,
): MvhSharePack {
  const { locale } = options;
  const siteUrl = resolveMvhShareSiteUrl(options.siteUrl);
  let siteHost = 'fenix-reader.sonderbox.cloud';
  try {
    siteHost = new URL(siteUrl).host;
  } catch {
    // normalizeSiteUrl already guarantees a parseable URL; keep the fallback.
  }

  const pages = formatNumber(summary.pagesTodayWhole, locale);
  const target = formatNumber(summary.targetPages, locale);
  const floor = formatNumber(summary.floorPages, locale);
  const remainingFloorValue = Math.max(0, Math.ceil(summary.remainingFloor));
  const remainingFloor = formatNumber(remainingFloorValue, locale);
  const streak = Math.max(0, Math.floor(summary.streak));
  const best = Math.max(0, Math.floor(summary.bestStreak));

  const streakKey = oneOrMany(
    streak,
    'mvh.shareCardStreakOne',
    'mvh.shareCardStreakMany',
  );
  const streakLine =
    streak > 0
      ? translate(locale, streakKey, { count: formatNumber(streak, locale) })
      : translate(locale, 'mvh.shareCardNoStreak');

  const bestLine =
    best > 0
      ? translate(
          locale,
          oneOrMany(best, 'mvh.shareCardBestOne', 'mvh.shareCardBestMany'),
          { count: formatNumber(best, locale) },
        )
      : null;

  const floorLine = summary.floorMet
    ? translate(
        locale,
        oneOrMany(
          summary.floorPages,
          'mvh.shareCardFloorMetOne',
          'mvh.shareCardFloorMetMany',
        ),
        { floor },
      )
    : translate(
        locale,
        oneOrMany(
          summary.floorPages,
          'mvh.shareCardFloorPendingOne',
          'mvh.shareCardFloorPendingMany',
        ),
        { floor, remaining: remainingFloor },
      );

  const goalLine = summary.targetMet
    ? translate(locale, 'mvh.shareCardGoalMet')
    : translate(
        locale,
        oneOrMany(
          summary.targetPages,
          'mvh.shareCardGoalLineOne',
          'mvh.shareCardGoalLineMany',
        ),
        { target },
      );

  const pageUnit = translate(
    locale,
    oneOrMany(summary.pagesTodayWhole, 'mvh.sharePageUnitOne', 'mvh.sharePageUnitMany'),
  );
  const goalPhrase = translate(
    locale,
    oneOrMany(summary.targetPages, 'mvh.shareCaptionGoalOne', 'mvh.shareCaptionGoalMany'),
    { target },
  );
  const captionStreak =
    streak > 0
      ? translate(
          locale,
          oneOrMany(
            streak,
            'mvh.shareCaptionStreakOne',
            'mvh.shareCaptionStreakMany',
          ),
          { count: formatNumber(streak, locale) },
        )
      : '';

  const caption = translate(locale, 'mvh.shareCaption', {
    pages,
    pageUnit,
    goal: goalPhrase,
    streak: captionStreak,
    url: siteUrl,
  });

  const model: MvhShareCardModel = {
    locale,
    dayKey: summary.dayKey,
    dateLabel: formatDateLabel(summary.dayKey, locale),
    pages,
    target,
    floor,
    remainingFloor,
    pagesValue: summary.pagesToday,
    targetValue: summary.targetPages,
    progressRatio: clampRatio(summary.pagesToday / Math.max(1, summary.targetPages)),
    floorRatio: clampRatio(summary.floorPages / Math.max(1, summary.targetPages)),
    floorMet: summary.floorMet,
    targetMet: summary.targetMet,
    streak,
    kicker: translate(locale, 'mvh.shareCardKicker'),
    metricLabel: translate(locale, 'mvh.shareCardMetricLabel'),
    floorLine,
    goalLine,
    chainLabel: translate(locale, 'mvh.shareCardChainLabel'),
    chainLine: streakLine,
    bestLine,
    tagline: translate(locale, 'mvh.shareCardTagline'),
    description: translate(locale, 'mvh.shareCardDescription'),
    cta: translate(locale, 'mvh.shareCardCta'),
    siteHost,
    siteUrl,
  };

  return {
    model,
    title: translate(locale, 'mvh.shareTitle'),
    caption,
    filename: `fenixreader-reading-${summary.dayKey}.png`,
  };
}

/* ------------------------------------------------------------------ */
/* Canvas painter                                                      */
/* ------------------------------------------------------------------ */

type SpacingContext = CanvasRenderingContext2D & { letterSpacing?: string };

function setFont(
  ctx: CanvasRenderingContext2D,
  size: number,
  weight: 400 | 500 | 600,
  family: string,
): void {
  ctx.font = `${weight} ${Math.round(size)}px ${family}`;
}

function trackedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  tracking: number,
): void {
  const spacingContext = ctx as SpacingContext;
  if ('letterSpacing' in spacingContext) {
    const previous = spacingContext.letterSpacing;
    spacingContext.letterSpacing = `${tracking}px`;
    ctx.fillText(text, x, y);
    spacingContext.letterSpacing = previous ?? '0px';
    return;
  }
  let cursor = x;
  for (const character of text) {
    ctx.fillText(character, cursor, y);
    cursor += ctx.measureText(character).width + tracking;
  }
}

/** Shrink a single-line label until it fits the content column. */
function fitSingleLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  options: {
    maxSize: number;
    minSize: number;
    weight: 400 | 500 | 600;
    family: string;
    tracking?: number;
  },
): number {
  const { maxSize, minSize, weight, family, tracking = 0 } = options;
  let size = maxSize;
  while (size > minSize) {
    setFont(ctx, size, weight, family);
    const width =
      tracking > 0
        ? ctx.measureText(text).width +
          Math.max(0, Array.from(text).length - 1) * tracking
        : ctx.measureText(text).width;
    if (width <= maxWidth) break;
    size -= 2;
  }
  setFont(ctx, size, weight, family);
  return size;
}

function drawWordmark(
  ctx: CanvasRenderingContext2D,
  x: number,
  baseline: number,
  size: number,
): void {
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = MVH_SHARE_COLORS.ink;
  setFont(ctx, size, 400, SANS);
  ctx.fillText('fenix', x, baseline);
  const firstWidth = ctx.measureText('fenix').width;
  setFont(ctx, size, 600, SANS);
  ctx.fillText('Reader', x + firstWidth, baseline);
}

/**
 * Paint the full story card onto an existing canvas context. Exported so a
 * unit test can assert the content and layout without a real canvas.
 */
export function drawMvhShareCard(
  ctx: CanvasRenderingContext2D,
  model: MvhShareCardModel,
): void {
  const W = MVH_SHARE_WIDTH;
  const H = MVH_SHARE_HEIGHT;

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  // Ground + hairline frame.
  ctx.fillStyle = MVH_SHARE_COLORS.ground;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = MVH_SHARE_COLORS.rule;
  ctx.lineWidth = 2;
  ctx.strokeRect(40, 40, W - 80, H - 80);

  // Header: locked wordmark left, localized date right.
  drawWordmark(ctx, MARGIN_X, 168, 48);
  fitSingleLine(ctx, model.dateLabel, CONTENT_WIDTH - 300, {
    maxSize: 28,
    minSize: 20,
    weight: 400,
    family: MONO,
  });
  ctx.textAlign = 'right';
  ctx.fillStyle = MVH_SHARE_COLORS.inkSoft;
  ctx.fillText(model.dateLabel, W - MARGIN_X, 162);
  ctx.textAlign = 'left';
  ctx.fillStyle = MVH_SHARE_COLORS.rule;
  ctx.fillRect(MARGIN_X, 214, CONTENT_WIDTH, 2);

  // Today's headline.
  fitSingleLine(ctx, model.kicker, CONTENT_WIDTH, {
    maxSize: 30,
    minSize: 20,
    weight: 500,
    family: MONO,
    tracking: 6,
  });
  ctx.fillStyle = MVH_SHARE_COLORS.goldText;
  trackedText(ctx, model.kicker, MARGIN_X, 310, 6);

  // Big metric: pages read vs the daily goal.
  const bigBaseline = 780;
  const suffix = `/ ${model.target}`;
  let bigSize = 420;
  let suffixSize = 126;
  while (bigSize > 140) {
    setFont(ctx, bigSize, 500, MONO);
    const bigWidth = ctx.measureText(model.pages).width;
    suffixSize = Math.max(64, Math.round(bigSize * 0.3));
    setFont(ctx, suffixSize, 500, MONO);
    const suffixWidth = ctx.measureText(suffix).width;
    if (bigWidth + 28 + suffixWidth <= CONTENT_WIDTH) break;
    bigSize -= 10;
  }
  setFont(ctx, bigSize, 500, MONO);
  const bigWidth = ctx.measureText(model.pages).width;
  ctx.fillStyle = MVH_SHARE_COLORS.ink;
  ctx.fillText(model.pages, MARGIN_X, bigBaseline);
  setFont(ctx, suffixSize, 500, MONO);
  ctx.fillStyle = MVH_SHARE_COLORS.inkSoft;
  ctx.fillText(suffix, MARGIN_X + bigWidth + 28, bigBaseline);

  fitSingleLine(ctx, model.metricLabel, CONTENT_WIDTH, {
    maxSize: 38,
    minSize: 26,
    weight: 400,
    family: SANS,
  });
  ctx.fillStyle = MVH_SHARE_COLORS.inkSoft;
  ctx.fillText(model.metricLabel, MARGIN_X, 858);

  // Progress rule toward the target, with a floor tick.
  const barTop = 930;
  const barHeight = 16;
  ctx.fillStyle = MVH_SHARE_COLORS.rule;
  ctx.fillRect(MARGIN_X, barTop, CONTENT_WIDTH, barHeight);
  const progressWidth = Math.round(CONTENT_WIDTH * model.progressRatio);
  if (progressWidth > 0) {
    ctx.fillStyle = MVH_SHARE_COLORS.gold;
    ctx.fillRect(MARGIN_X, barTop, progressWidth, barHeight);
  }
  const floorX = Math.min(
    MARGIN_X + CONTENT_WIDTH - 6,
    Math.max(MARGIN_X, MARGIN_X + CONTENT_WIDTH * model.floorRatio - 3),
  );
  ctx.fillStyle = MVH_SHARE_COLORS.ink;
  ctx.fillRect(floorX, barTop - 16, 6, barHeight + 32);

  // Floor / goal labels share one row; shrink them together when needed.
  let labelSize = 32;
  while (labelSize > 22) {
    setFont(ctx, labelSize, 400, SANS);
    const needed =
      ctx.measureText(model.floorLine).width +
      32 +
      ctx.measureText(model.goalLine).width;
    if (needed <= CONTENT_WIDTH) break;
    labelSize -= 2;
  }
  setFont(ctx, labelSize, 400, SANS);
  ctx.textAlign = 'left';
  ctx.fillStyle = model.floorMet
    ? MVH_SHARE_COLORS.goldText
    : MVH_SHARE_COLORS.inkSoft;
  ctx.fillText(model.floorLine, MARGIN_X, 1014);
  ctx.textAlign = 'right';
  ctx.fillStyle = model.targetMet
    ? MVH_SHARE_COLORS.goldText
    : MVH_SHARE_COLORS.inkSoft;
  ctx.fillText(model.goalLine, W - MARGIN_X, 1014);
  ctx.textAlign = 'left';

  ctx.fillStyle = MVH_SHARE_COLORS.rule;
  ctx.fillRect(MARGIN_X, 1096, CONTENT_WIDTH, 2);

  // Chain block.
  fitSingleLine(ctx, model.chainLabel, CONTENT_WIDTH, {
    maxSize: 30,
    minSize: 20,
    weight: 500,
    family: MONO,
    tracking: 6,
  });
  ctx.fillStyle = MVH_SHARE_COLORS.goldText;
  trackedText(ctx, model.chainLabel, MARGIN_X, 1184, 6);

  fitSingleLine(ctx, model.chainLine, CONTENT_WIDTH, {
    maxSize: 108,
    minSize: 56,
    weight: 600,
    family: SANS,
  });
  ctx.fillStyle = MVH_SHARE_COLORS.ink;
  ctx.fillText(model.chainLine, MARGIN_X, 1340);

  if (model.bestLine) {
    fitSingleLine(ctx, model.bestLine, CONTENT_WIDTH, {
      maxSize: 34,
      minSize: 24,
      weight: 400,
      family: SANS,
    });
    ctx.fillStyle = MVH_SHARE_COLORS.inkSoft;
    ctx.fillText(model.bestLine, MARGIN_X, 1414);
  }

  ctx.fillStyle = MVH_SHARE_COLORS.rule;
  ctx.fillRect(MARGIN_X, 1508, CONTENT_WIDTH, 2);

  // Footer: invitation + public URL (the only external payload on the card).
  fitSingleLine(ctx, model.tagline, CONTENT_WIDTH, {
    maxSize: 60,
    minSize: 40,
    weight: 600,
    family: SANS,
  });
  ctx.fillStyle = MVH_SHARE_COLORS.ink;
  ctx.fillText(model.tagline, MARGIN_X, 1608);

  fitSingleLine(ctx, model.description, CONTENT_WIDTH, {
    maxSize: 36,
    minSize: 26,
    weight: 400,
    family: SANS,
  });
  ctx.fillStyle = MVH_SHARE_COLORS.inkSoft;
  ctx.fillText(model.description, MARGIN_X, 1674);

  ctx.fillStyle = MVH_SHARE_COLORS.gold;
  ctx.fillRect(MARGIN_X, 1734, 96, 4);

  fitSingleLine(ctx, model.cta, CONTENT_WIDTH, {
    maxSize: 30,
    minSize: 22,
    weight: 400,
    family: SANS,
  });
  ctx.fillStyle = MVH_SHARE_COLORS.inkSoft;
  ctx.fillText(model.cta, MARGIN_X, 1790);

  fitSingleLine(ctx, model.siteHost, CONTENT_WIDTH, {
    maxSize: 36,
    minSize: 26,
    weight: 500,
    family: MONO,
  });
  ctx.fillStyle = MVH_SHARE_COLORS.goldText;
  ctx.fillText(model.siteHost, MARGIN_X, 1848);

  ctx.restore();
}

/** Render the pack into a fresh 1080 × 1920 canvas. */
export function renderMvhShareCardCanvas(pack: MvhSharePack): HTMLCanvasElement {
  if (typeof document === 'undefined') {
    throw new Error('mvh-share-unavailable');
  }
  const canvas = document.createElement('canvas');
  canvas.width = MVH_SHARE_WIDTH;
  canvas.height = MVH_SHARE_HEIGHT;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d', { alpha: false });
  } catch {
    ctx = null;
  }
  if (!ctx) throw new Error('mvh-share-unavailable');
  drawMvhShareCard(ctx, pack.model);
  return canvas;
}

/**
 * Render the pack to a PNG blob. Waits for the app's self-hosted IBM Plex
 * faces so exported text matches the on-screen card instead of a fallback.
 */
export async function renderMvhShareCardBlob(pack: MvhSharePack): Promise<Blob> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // A blocked font load still lets the card render in the fallback face.
    }
  }
  const canvas = renderMvhShareCardCanvas(pack);
  return new Promise<Blob>((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('mvh-share-encode-failed'));
      }, MVH_SHARE_MIME);
    } catch (error) {
      reject(error);
    }
  });
}
