/**
 * LandingDemo — the hero demo state machine.
 *
 * This file is the *lazy* half: `HeroDemo.astro` renders the static miniature
 * and a tiny loader, and only imports this module when the demo scrolls into
 * view. Nothing here imports the reader, epub.js, pdf.js, Supabase or the AI
 * client; the demo is plain DOM plus one `requestAnimationFrame` loop.
 *
 * One loop drives every continuous visual through CSS custom properties:
 *   --p       progress inside the current beat (0–1)
 *   --open    shelf → reader crossfade
 *   --turn    page-turn slide
 *   --select  gold sentence highlight
 *
 * Pausing therefore freezes the visuals for free: the loop stops advancing
 * `--p`, and no CSS animation or timer keeps running behind the user's back.
 */
import {
  LANDING_BEATS,
  LANDING_DEMO_TOTAL_MS,
  LANDING_SELECT_BEAT,
} from './beats';

const EASE_OUT = (t: number): number => 1 - Math.pow(1 - t, 3);

function clamp01(value: number): number {
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

export function initLandingDemo(root: HTMLElement): void {
  if (root.dataset.mounted === 'true') return;
  root.dataset.mounted = 'true';

  const caption = root.querySelector<HTMLElement>('[data-demo-caption]');
  const stage = root.querySelector<HTMLElement>('[data-demo-stage]');
  const toggle = root.querySelector<HTMLButtonElement>('[data-demo-toggle]');
  const toggleLabel = root.querySelector<HTMLElement>('[data-demo-toggle-label]');
  const replay = root.querySelector<HTMLButtonElement>('[data-demo-replay]');
  const progress = root.querySelector<HTMLElement>('[data-demo-progress]');
  const segments = Array.from(
    root.querySelectorAll<HTMLElement>('[data-demo-seg]'),
  );
  const words = Array.from(root.querySelectorAll<HTMLElement>('[data-demo-word]'));

  // The page language owns the words. HeroDemo.astro renders each caption on
  // its progress segment and the control labels as data attributes; the runner
  // reads them instead of carrying a second English dictionary.
  const beatCaption = (beatIndex: number): string =>
    segments[beatIndex]?.dataset.caption ?? '';
  const valueTextTemplate = progress?.dataset.valuetextTemplate ?? '{caption}';
  const labels = {
    play: toggle?.dataset.labelPlay ?? 'Play demo',
    pause: toggle?.dataset.labelPause ?? 'Pause demo',
    resume: toggle?.dataset.labelResume ?? 'Resume demo',
    playAria: toggle?.dataset.ariaPlay ?? 'Play the demo',
    pauseAria: toggle?.dataset.ariaPause ?? 'Pause the demo',
    resumeAria: toggle?.dataset.ariaResume ?? 'Resume the demo',
  };

  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

  let started = false;
  let userPaused = false;
  let index = 0;
  let elapsed = 0;
  let raf = 0;
  let lastFrame = 0;
  let lastPaintedBeat = -1;
  let lastWord = -1;
  let lastAriaValue = -1;

  /**
   * Passive pauses: the demo is out of view, the pointer rests on the screen,
   * or keyboard focus is on it. Clicking the control is the only *persistent*
   * pause (`userPaused`), so moving the mouse away never silently resumes a
   * demo the reader explicitly stopped.
   */
  const passivePauses = new Set<'hover' | 'focus' | 'offscreen'>();

  // Until the first observer callback says otherwise, do not assume the demo
  // is on screen: the lazy chunk can arrive after the reader has scrolled past.
  if ('IntersectionObserver' in window) passivePauses.add('offscreen');

  const running = (): boolean =>
    started &&
    !userPaused &&
    passivePauses.size === 0 &&
    !document.hidden;

  function paint(beatIndex: number, value: number): void {
    const beat = LANDING_BEATS[beatIndex];
    if (!beat) return;

    const p = clamp01(value);
    root.style.setProperty('--p', p.toFixed(4));

    // Shelf → reader. `open` crossfades with the beat; `reset` crossfades the
    // other way so the loop closes on the shelf instead of snapping home.
    let open = beat.scene === 'reader' ? 1 : 0;
    if (beat.id === 'open') open = EASE_OUT(p);
    else if (beat.id === 'reset') open = 1 - EASE_OUT(clamp01(p * 1.6));
    root.style.setProperty('--open', open.toFixed(4));

    // Page turn: the second page slides in from the right over the first.
    const turn = beat.id === 'turn' ? EASE_OUT(p) : 0;
    root.style.setProperty('--turn', turn.toFixed(4));

    // The sentence highlight is drawn during `select` and then stays put for
    // every action that follows: the quote is not lost between beats.
    let select = 0;
    if (beatIndex > LANDING_SELECT_BEAT) select = 1;
    else if (beatIndex === LANDING_SELECT_BEAT) {
      select = EASE_OUT(clamp01(p * 1.9));
    }
    root.style.setProperty('--select', select.toFixed(4));

    if (beatIndex !== lastPaintedBeat) {
      segments.forEach((segment, segmentIndex) => {
        segment.toggleAttribute('data-done', segmentIndex < beatIndex);
        segment.toggleAttribute('data-current', segmentIndex === beatIndex);
        segment.style.setProperty(
          '--fill',
          segmentIndex < beatIndex ? '1' : '0',
        );
      });
      lastPaintedBeat = beatIndex;
    }
    segments[beatIndex]?.style.setProperty('--fill', p.toFixed(4));

    // Word captions. The same word stays lit while its slice of the beat runs,
    // so a paused demo keeps the caption exactly where the eye left it.
    if (beat.id === 'listen' && words.length > 0) {
      const activeWord = Math.min(
        words.length - 1,
        Math.floor(p * words.length),
      );
      if (activeWord !== lastWord) {
        words.forEach((word, wordIndex) => {
          word.classList.toggle('is-spoken', wordIndex < activeWord);
          word.classList.toggle('is-current', wordIndex === activeWord);
        });
        lastWord = activeWord;
      }
    } else if (lastWord !== -1) {
      for (const word of words) {
        word.classList.remove('is-spoken', 'is-current');
      }
      lastWord = -1;
    }

    // The progressbar is a real progressbar for assistive tech, but updating
    // aria-valuenow at 60 Hz is noise. Repaint it in quarter-second steps.
    const completed = LANDING_BEATS.slice(0, beatIndex).reduce(
      (sum, item) => sum + item.duration,
      0,
    );
    const totalValue = Math.round(completed + p * beat.duration);
    if (
      progress &&
      (lastAriaValue < 0 ||
        totalValue < lastAriaValue ||
        totalValue - lastAriaValue >= 250 ||
        totalValue >= LANDING_DEMO_TOTAL_MS)
    ) {
      progress.setAttribute('aria-valuenow', String(totalValue));
      lastAriaValue = totalValue;
    }
  }

  function applyBeat(nextIndex: number): void {
    const count = LANDING_BEATS.length;
    index = ((nextIndex % count) + count) % count;
    const beat = LANDING_BEATS[index];
    if (!beat) return;

    elapsed = 0;
    root.dataset.beat = beat.id;
    root.dataset.page = String(beat.page);
    root.dataset.scene = beat.scene;

    const text = beatCaption(index);
    if (caption) caption.textContent = text;
    progress?.setAttribute(
      'aria-valuetext',
      valueTextTemplate
        .replace('{index}', String(index + 1))
        .replace('{count}', String(count))
        .replace('{caption}', text),
    );

    lastPaintedBeat = -1;
    lastWord = -1;
    paint(index, 0);
  }

  function sync(): void {
    const playing = running();

    // The control reflects the explicit pause, not the passive ones: while the
    // pointer rests on the screen the button still offers "Pause", so moving
    // toward it cannot flip the label under the reader's hand.
    const actionPaused = started && !userPaused;
    root.dataset.playing = actionPaused ? 'true' : 'false';

    const label = !started
      ? labels.play
      : userPaused
        ? labels.resume
        : labels.pause;
    if (toggleLabel) toggleLabel.textContent = label;
    if (toggle) {
      toggle.setAttribute(
        'aria-label',
        !started
          ? labels.playAria
          : userPaused
            ? labels.resumeAria
            : labels.pauseAria,
      );
      toggle.setAttribute('title', label);
    }

    if (playing) {
      if (raf === 0) {
        lastFrame = 0;
        raf = window.requestAnimationFrame(frame);
      }
      return;
    }

    if (raf !== 0) {
      window.cancelAnimationFrame(raf);
      raf = 0;
      lastFrame = 0;
    }
  }

  function restart(): void {
    started = true;
    userPaused = false;
    delete root.dataset.static;
    root.dataset.started = 'true';
    applyBeat(0);
    sync();
  }

  function frame(now: number): void {
    if (!running()) {
      raf = 0;
      lastFrame = 0;
      return;
    }

    const beat = LANDING_BEATS[index];
    if (!beat) {
      raf = 0;
      return;
    }

    // A capped delta keeps a background tab or a long paint from skipping
    // half the script when the loop resumes.
    const delta = lastFrame === 0 ? 0 : Math.min(now - lastFrame, 80);
    lastFrame = now;
    elapsed += delta;

    const p = Math.min(1, elapsed / beat.duration);
    paint(index, p);

    if (elapsed >= beat.duration) applyBeat(index + 1);

    raf = window.requestAnimationFrame(frame);
  }

  /* ------------------------------------------------------------------ */
  /* Controls                                                           */
  /* ------------------------------------------------------------------ */

  toggle?.addEventListener('click', () => {
    if (!started) {
      restart();
      return;
    }
    userPaused = !userPaused;
    sync();
  });

  replay?.addEventListener('click', () => {
    restart();
  });

  /* ------------------------------------------------------------------ */
  /* Passive pauses                                                     */
  /* ------------------------------------------------------------------ */

  stage?.addEventListener('pointerenter', (event) => {
    // Touch devices synthesize hover on tap and never send a reliable leave.
    if (event.pointerType === 'touch') return;
    passivePauses.add('hover');
    sync();
  });

  stage?.addEventListener('pointerleave', () => {
    passivePauses.delete('hover');
    sync();
  });

  stage?.addEventListener('focusin', () => {
    if (!stage) return;
    // Pointer focus parks on a tabindex element in some mobile browsers and
    // would leave the tour paused with a "Pause" label. Only keyboard focus
    // (the visible focus ring) is the "focus pauses" contract.
    if (!stage.matches(':focus-visible')) return;
    passivePauses.add('focus');
    sync();
  });

  stage?.addEventListener('focusout', (event) => {
    if (!stage) return;
    const next = event.relatedTarget;
    if (next instanceof Node && stage.contains(next)) return;
    passivePauses.delete('focus');
    sync();
  });

  /* ------------------------------------------------------------------ */
  /* Visibility                                                         */
  /* ------------------------------------------------------------------ */

  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        const onScreen =
          entry.isIntersecting && entry.intersectionRatio >= 0.15;
        if (onScreen) passivePauses.delete('offscreen');
        else passivePauses.add('offscreen');
        sync();
      },
      { threshold: [0, 0.15, 0.5] },
    );
    observer.observe(root);
  }

  const onVisibilityChange = (): void => {
    sync();
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  const onMotionPreference = (): void => {
    root.dataset.reduced = motionQuery.matches ? 'true' : 'false';
    if (motionQuery.matches && started && !userPaused) {
      userPaused = true;
    }
    sync();
  };
  motionQuery.addEventListener('change', onMotionPreference);

  /* ------------------------------------------------------------------ */
  /* Boot                                                               */
  /* ------------------------------------------------------------------ */

  root.dataset.reduced = motionQuery.matches ? 'true' : 'false';
  root.dataset.playing = 'false';
  root.dataset.scene = LANDING_BEATS[0]?.scene ?? 'shelf';
  root.dataset.page = String(LANDING_BEATS[0]?.page ?? 1);

  if (motionQuery.matches) {
    // No autoplay. The CSS still frame stays on screen and the control reads
    // "Play demo"; pressing it starts the same state machine from beat one.
    root.dataset.static = 'true';
    const staticText = progress?.dataset.staticValuetext ?? 'Static preview';
    progress?.setAttribute('aria-valuetext', staticText);
    sync();
    return;
  }

  restart();

  // `init` is called only when the demo intersects, but scrolling can continue
  // while the lazy chunk downloads. The observer above is registered before
  // this line, so its first callback corrects a demo that is already off
  // screen (and no frames advance until it does).
}
