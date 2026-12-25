/**
 * Localized MVH share pack + story-card painter. Pure model assertions cover
 * English/Spanish copy, plural forms, progress ratios and URL sanitation; the
 * painter test uses a recording fake context so no real canvas is required.
 */
import { describe, expect, it } from 'vitest';
import {
  buildMvhSharePack,
  DEFAULT_MVH_SHARE_SITE_URL,
  drawMvhShareCard,
  MVH_SHARE_COLORS,
  MVH_SHARE_HEIGHT,
  MVH_SHARE_WIDTH,
  resolveMvhShareSiteUrl,
} from '../../src/lib/mvh/share';
import type { MvhSummary } from '../../src/lib/mvh/types';

const SITE = 'https://fenix-reader.sonderbox.cloud/';

function summary(overrides: Partial<MvhSummary> = {}): MvhSummary {
  return {
    dayKey: '2026-12-25',
    onboarded: true,
    floorPages: 5,
    targetPages: 12,
    reminderWindow: '20:00',
    pagesToday: 9,
    pagesTodayWhole: 9,
    remainingFloor: 0,
    remainingTarget: 3,
    floorMet: true,
    targetMet: false,
    streak: 4,
    bestStreak: 12,
    streakPendingToday: false,
    ...overrides,
  };
}

describe('MVH share pack', () => {
  it('builds the English card model, caption and safe filename', () => {
    const pack = buildMvhSharePack(summary(), { locale: 'en', siteUrl: SITE });

    expect(pack.filename).toBe('fenixreader-reading-2026-12-25.png');
    expect(pack.title).toBe('Share today’s reading');
    expect(pack.caption).toBe(
      'Today I read 9 pages of my 12-page goal · 4-day chain on fenixReader. Read with me: https://fenix-reader.sonderbox.cloud/',
    );
    expect(pack.model).toMatchObject({
      locale: 'en',
      dayKey: '2026-12-25',
      pages: '9',
      target: '12',
      floor: '5',
      floorMet: true,
      targetMet: false,
      streak: 4,
      kicker: 'TODAY’S READING',
      metricLabel: 'pages read · daily goal',
      floorLine: 'Floor protected · 5 pages',
      goalLine: 'Goal 12 pages',
      chainLabel: 'READING CHAIN',
      chainLine: '4-day chain',
      bestLine: 'Best: 12 days',
      tagline: 'Read more, every day.',
      description: 'Offline-first EPUB & PDF reader',
      cta: 'Open it free at',
      siteHost: 'fenix-reader.sonderbox.cloud',
      siteUrl: SITE,
    });
    expect(pack.model.dateLabel).toMatch(/December 25/);
    expect(pack.model.progressRatio).toBeCloseTo(9 / 12, 6);
    expect(pack.model.floorRatio).toBeCloseTo(5 / 12, 6);
  });

  it('builds the Spanish card model and caption', () => {
    const pack = buildMvhSharePack(summary(), { locale: 'es', siteUrl: SITE });

    expect(pack.title).toBe('Comparte la lectura de hoy');
    expect(pack.caption).toBe(
      'Hoy leí 9 páginas de mi meta de 12 páginas · cadena de 4 días en fenixReader. Lee conmigo: https://fenix-reader.sonderbox.cloud/',
    );
    expect(pack.model).toMatchObject({
      locale: 'es',
      kicker: 'LECTURA DE HOY',
      metricLabel: 'páginas leídas · meta diaria',
      floorLine: 'Piso protegido · 5 páginas',
      goalLine: 'Meta 12 páginas',
      chainLabel: 'CADENA DE LECTURA',
      chainLine: 'Cadena de 4 días',
      bestLine: 'Mejor: 12 días',
      tagline: 'Lee más, todos los días.',
      description: 'Lector EPUB y PDF sin conexión',
      cta: 'Ábrelo gratis en',
    });
    expect(pack.model.dateLabel).toMatch(/25 de diciembre/);
  });

  it('uses singular copy when one page, one goal and a one-day chain', () => {
    const one = summary({
      floorPages: 1,
      targetPages: 1,
      pagesToday: 1,
      pagesTodayWhole: 1,
      remainingFloor: 0,
      remainingTarget: 0,
      floorMet: true,
      targetMet: true,
      streak: 1,
      bestStreak: 1,
    });

    const en = buildMvhSharePack(one, { locale: 'en', siteUrl: SITE });
    expect(en.model.floorLine).toBe('Floor protected · 1 page');
    expect(en.model.goalLine).toBe('Daily goal reached');
    expect(en.model.chainLine).toBe('1-day chain');
    expect(en.model.bestLine).toBe('Best: 1 day');
    expect(en.caption).toBe(
      'Today I read 1 page of my 1-page goal · 1-day chain on fenixReader. Read with me: https://fenix-reader.sonderbox.cloud/',
    );

    const es = buildMvhSharePack(one, { locale: 'es', siteUrl: SITE });
    expect(es.model.floorLine).toBe('Piso protegido · 1 página');
    expect(es.model.goalLine).toBe('Meta diaria cumplida');
    expect(es.model.chainLine).toBe('Cadena de 1 día');
    expect(es.model.bestLine).toBe('Mejor: 1 día');
    expect(es.caption).toBe(
      'Hoy leí 1 página de mi meta de 1 página · cadena de 1 día en fenixReader. Lee conmigo: https://fenix-reader.sonderbox.cloud/',
    );
  });

  it('handles a pending floor, no streak and a met goal at 100% progress', () => {
    const pending = buildMvhSharePack(
      summary({
        pagesToday: 2,
        pagesTodayWhole: 2,
        remainingFloor: 3.2,
        remainingTarget: 10,
        floorMet: false,
        targetMet: false,
        streak: 0,
        bestStreak: 0,
      }),
      { locale: 'en', siteUrl: SITE },
    );
    expect(pending.model.floorLine).toBe('4 to floor of 5 pages');
    expect(pending.model.goalLine).toBe('Goal 12 pages');
    expect(pending.model.chainLine).toBe('Start your chain today');
    expect(pending.model.bestLine).toBeNull();
    expect(pending.model.progressRatio).toBeCloseTo(2 / 12, 6);
    expect(pending.caption).not.toContain('chain on');

    const over = buildMvhSharePack(
      summary({
        pagesToday: 20,
        pagesTodayWhole: 20,
        remainingFloor: 0,
        remainingTarget: 0,
        floorMet: true,
        targetMet: true,
        streak: 10,
        bestStreak: 10,
      }),
      { locale: 'es', siteUrl: SITE },
    );
    expect(over.model.progressRatio).toBe(1);
    expect(over.model.goalLine).toBe('Meta diaria cumplida');
    expect(over.model.chainLine).toBe('Cadena de 10 días');
    expect(over.model.bestLine).toBe('Mejor: 10 días');
  });

  it('sanitizes the site URL and falls back to the production origin', () => {
    expect(resolveMvhShareSiteUrl('https://example.com/read?x=1')).toBe(
      'https://example.com/read?x=1',
    );
    expect(resolveMvhShareSiteUrl('javascript:alert(1)')).toBe(DEFAULT_MVH_SHARE_SITE_URL);
    expect(resolveMvhShareSiteUrl('not a url')).toBe(DEFAULT_MVH_SHARE_SITE_URL);
    expect(resolveMvhShareSiteUrl('')).toBe(DEFAULT_MVH_SHARE_SITE_URL);

    const pack = buildMvhSharePack(summary(), {
      locale: 'en',
      siteUrl: 'javascript:alert(1)',
    });
    expect(pack.model.siteUrl).toBe(DEFAULT_MVH_SHARE_SITE_URL);
    expect(pack.model.siteHost).toBe('fenix-reader.sonderbox.cloud');
    expect(pack.caption).toContain(DEFAULT_MVH_SHARE_SITE_URL);
  });
});

interface RecordedText {
  text: string;
  x: number;
  y: number;
  fill: string;
  align: string;
}

interface RecordedRect {
  x: number;
  y: number;
  w: number;
  h: number;
  fill: string;
}

function recordingContext() {
  const texts: RecordedText[] = [];
  const rects: RecordedRect[] = [];
  const context = {
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    textAlign: 'left',
    textBaseline: 'alphabetic',
    letterSpacing: '0px',
    measureText(text: string) {
      const match = /(\d+(?:\.\d+)?)px/.exec(this.font);
      const size = match ? Number(match[1]) : 16;
      const mono = /Mono/.test(this.font);
      return { width: text.length * size * (mono ? 0.6 : 0.55) } as TextMetrics;
    },
    fillText(text: unknown, x: number, y: number) {
      texts.push({
        text: String(text),
        x,
        y,
        fill: String(this.fillStyle),
        align: String(this.textAlign),
      });
    },
    fillRect(x: number, y: number, w: number, h: number) {
      rects.push({ x, y, w, h, fill: String(this.fillStyle) });
    },
    strokeRect() {},
    save() {},
    restore() {},
  };
  return {
    ctx: context as unknown as CanvasRenderingContext2D,
    texts,
    rects,
  };
}

describe('MVH share card painter', () => {
  it('paints the metrics, localized copy, brand footer and progress bar', () => {
    const pack = buildMvhSharePack(summary(), { locale: 'en', siteUrl: SITE });
    const { ctx, texts, rects } = recordingContext();
    drawMvhShareCard(ctx, pack.model);

    const drawn = texts.map((entry) => entry.text);
    expect(drawn).toEqual(
      expect.arrayContaining([
        'fenix',
        'Reader',
        'TODAY’S READING',
        '9',
        '/ 12',
        'pages read · daily goal',
        'Floor protected · 5 pages',
        'Goal 12 pages',
        'READING CHAIN',
        '4-day chain',
        'Best: 12 days',
        'Read more, every day.',
        'Offline-first EPUB & PDF reader',
        'Open it free at',
        'fenix-reader.sonderbox.cloud',
      ]),
    );

    // Canvas dimensions come from the exported story size.
    expect(MVH_SHARE_WIDTH).toBe(1080);
    expect(MVH_SHARE_HEIGHT).toBe(1920);
    expect(rects[0]).toMatchObject({
      x: 0,
      y: 0,
      w: 1080,
      h: 1920,
      fill: MVH_SHARE_COLORS.ground,
    });

    // Gold progress fill: 9 of 12 pages across 888px of content.
    const progressFill = rects.find(
      (rect) => rect.y === 930 && rect.fill === MVH_SHARE_COLORS.gold,
    );
    expect(progressFill).toBeDefined();
    expect(progressFill?.w).toBe(Math.round(888 * (9 / 12)));
    expect(progressFill?.h).toBe(16);
  });

  it('paints the Spanish card with the pending floor and goal-reached labels', () => {
    const pack = buildMvhSharePack(
      summary({
        floorPages: 2,
        targetPages: 2,
        pagesToday: 2,
        pagesTodayWhole: 2,
        remainingTarget: 0,
        floorMet: true,
        targetMet: true,
      }),
      { locale: 'es', siteUrl: SITE },
    );
    const { ctx, texts, rects } = recordingContext();
    drawMvhShareCard(ctx, pack.model);

    const drawn = texts.map((entry) => entry.text);
    expect(drawn).toEqual(
      expect.arrayContaining([
        'LECTURA DE HOY',
        'páginas leídas · meta diaria',
        'Piso protegido · 2 páginas',
        'Meta diaria cumplida',
        'CADENA DE LECTURA',
        'Cadena de 4 días',
        'Mejor: 12 días',
        'Lee más, todos los días.',
        'Lector EPUB y PDF sin conexión',
        'Ábrelo gratis en',
        'fenix-reader.sonderbox.cloud',
      ]),
    );
    const progressFill = rects.find(
      (rect) => rect.y === 930 && rect.fill === MVH_SHARE_COLORS.gold,
    );
    expect(progressFill?.w).toBe(888);
  });
});
