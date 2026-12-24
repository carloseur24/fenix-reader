/**
 * The hero demo script.
 *
 * Pure data: no DOM, no browser APIs, no imports. `HeroDemo.astro` renders the
 * progress segments; the lazily-loaded runner uses the same list so timing,
 * the visible caption and the `data-beat` attribute can never drift apart.
 *
 * The words for each beat live in `copy.ts` (`hero.demo.captions`), keyed by
 * `id`, so the demo follows the page language instead of the app locale.
 *
 * `id` is a stable contract for the E2E phase: the demo root carries
 * `data-beat="<id>"` and tests assert the order below.
 */

export type LandingBeatId =
  | 'shelf'
  | 'open'
  | 'turn'
  | 'select'
  | 'actions'
  | 'translate'
  | 'listen'
  | 'note'
  | 'reset';

export interface LandingBeat {
  /** `data-beat` value on `.landing-demo`. Stable for tests. */
  id: LandingBeatId;
  /** How long the beat stays on screen, in milliseconds. */
  duration: number;
  /** Which full-screen scene sits behind the beat. */
  scene: 'shelf' | 'reader';
  /** The book page shown once the beat starts. `turn` slides page 2 in. */
  page: 1 | 2;
}

export const LANDING_BEATS: readonly LandingBeat[] = [
  { id: 'shelf', duration: 2_400, scene: 'shelf', page: 1 },
  { id: 'open', duration: 2_100, scene: 'reader', page: 1 },
  { id: 'turn', duration: 1_800, scene: 'reader', page: 1 },
  { id: 'select', duration: 2_300, scene: 'reader', page: 2 },
  { id: 'actions', duration: 2_600, scene: 'reader', page: 2 },
  { id: 'translate', duration: 3_600, scene: 'reader', page: 2 },
  { id: 'listen', duration: 4_400, scene: 'reader', page: 2 },
  { id: 'note', duration: 2_800, scene: 'reader', page: 2 },
  { id: 'reset', duration: 1_600, scene: 'shelf', page: 1 },
];

/** Total run time of one full loop, in milliseconds. */
export const LANDING_DEMO_TOTAL_MS = LANDING_BEATS.reduce(
  (total, beat) => total + beat.duration,
  0,
);

/** Index after which the selected sentence stays highlighted. */
export const LANDING_SELECT_BEAT = LANDING_BEATS.findIndex(
  (beat) => beat.id === 'select',
);
