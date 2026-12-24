# Listen & voice

Listen, chat read-aloud and chat dictation all use the browser's own speech
stack. The app ships no audio service: it never records the reader's voice,
never stores audio and never calls a transcription endpoint. The sentence
caption is the guaranteed layer; per-word timing and the in-page EPUB mark are
progressive enhancement. PDF gets the caption band and nothing painted into the
page.

| Piece | Owner |
|---|---|
| One speech queue, transport and window events | `src/lib/tts/controller.ts` |
| Browser queue, pause/resume, boundary clamping | `src/lib/tts/speech.ts` |
| Sentence splitting into utterance-sized parts | `src/lib/tts/sentences.ts` |
| Caption protocol and pure slice helper | `src/lib/tts/caption.ts` |
| Voice list, language labels and defaults | `src/lib/tts/voices.ts` |
| Listen pane (full transport) | `src/components/player/ListenPane.tsx`, `src/components/player/use-speech.ts` |
| Caption band over the reading stage | `src/components/player/SpeechCaption.tsx`, `src/components/player/player.css` |
| Transient EPUB word/sentence mark | `src/lib/epub/fonts.ts`, `src/components/epub/EpubReader.tsx` |
| Chat read-aloud button | `src/components/chat/ReadAloudButton.tsx` |
| Dictation hook and recognizer | `src/lib/voice/use-dictation.ts`, `src/lib/voice/recognition.ts` |

## One queue, one controller

`speechSynthesis` is a browser-global singleton. Two `SpeechReader` instances
would queue over each other, so `src/lib/tts/controller.ts` owns the only one.
It creates the reader lazily on first use, so importing the module during
`astro build` touches no browser API.

The controller surface:

- `speak(text, options)` stops the current queue, replaces the text and plays.
  Starting Listen, another chapter or a chat answer can never overlap; the new
  request wins.
- `setText(text)` arms a chapter without speaking. Listen uses it so the
  sentence count and progress bar are ready before Play.
- `play()`, `pause()`, `stop()`, `resume()`. `resume()` is a no-op unless the
  snapshot is `paused`; starting from idle is `play()`, not `resume()`.
- `setRate()` (clamped 0.8–1.5×), `setVoice()`, `getRate()`, `getVoice()`.
  Changing either while playing restarts the current sentence.
- `getSnapshot()` returns `{ status, sentence, sentenceCount, error }`, where
  `sentence` is 1-based and `0` before the first press. `subscribe()` mirrors
  it; `getServerSnapshot()` is always idle.
- `dispose()` removes listeners, cancels the browser queue and unbinds the
  window hooks. `rate`, `voice` and `language` return to their defaults.

The controller publishes:

- `rr:tts-state` with `{ speaking, status, sentence, sentenceCount, error }`.
  `speaking` is true only while `status === 'playing'`, which preserves the old
  `{ speaking }` contract. The music player ducks on it, and stops ducking on a
  pause.
- `rr:tts-boundary` with `{ partIndex, charIndex, charLength, word, sentence }`
  for the caption band and the EPUB mark.
- It listens for `rr:dictation-start` (stop speech) and `rr:tts-command`
  (pause/resume/stop from the caption island).

`useSpeech()` is the React binding. It never constructs an engine; it
subscribes to the controller, forwards transport calls and keeps the voice list.
Leaving Listen stops the shared queue. `ListenPane` reads chapter text through
`ReaderHandle.getChapterText()`, never through a second EPUB parse. "Read from
here" re-reads the current chapter from its beginning because the handle exposes
chapter text, not a character offset; the pane re-arms when the reader has moved
to a different chapter.

## Sentences, parts and boundaries

`src/lib/tts/sentences.ts` normalizes whitespace, soft hyphens and zero-width
marks, then segments with `Intl.Segmenter` when available and a punctuation
scanner otherwise. Abbreviations such as `Dr.` and `etc.` do not split.

The queue rules:

- One utterance per sentence-sized part, in reading order.
- A part is at most 180 characters (`MAX_SPEECH_CHARS`). Longer sentences are
  cut at the nearest clause mark after the first third, keeping Chrome's long
  utterance stall out of the picture.
- A chapter is capped at 4,000 parts (`MAX_SPEECH_PARTS`); the rest is dropped.
- Pause cancels the current utterance and keeps the cursor. Resume speaks the
  same sentence again from its start; it does not resume mid-word.
- A finished chapter replays from the top. A run counter rejects callbacks from
  utterances cancelled by pause, seek or teardown.
- Chrome pauses synthesis in a hidden tab; on `visibilitychange` back to
  visible, a session the reader did not pause resumes. This never overrides a
  deliberate Pause.

Word timing is optional. At the start of every part the reader emits a
sentence-sized fallback boundary (`word: ''`, `charIndex: 0`,
`charLength: sentence.length`). A later `word` event refines it. The reader:

- ignores `sentence` events and other non-word names;
- clamps offsets to the current part and derives bounds from the word under the
  index when the engine sends zero length;
- drops non-increasing offsets within a part, stale runs, and more than 500
  boundary events per second;
- swallows a throwing boundary listener.

A browser with no `onboundary` therefore shows the whole sentence immediately
and keeps it until the next part. Word marks are never required for the band to
be useful, and the EPUB mark also falls back to the sentence.

## Caption band

`SpeechCaption` is mounted once in `src/pages/read/[id].astro` as a
`client:only` island. It subscribes to `rr:tts-state` and `rr:tts-boundary` and
is visible exactly while the status is `playing` or `paused`; a boundary is
cleared when speech stops or ends.

Rendering rules:

- The current sentence is split around the spoken word with
  `splitCaptionBoundary()` (`src/lib/tts/caption.ts`). The visible text always
  comes from the sentence slice; the event's `word` field only says whether to
  draw a `<mark>`. A malformed event cannot inject text the reader did not see.
- An empty `word` (the sentence fallback) renders the sentence with no mark.
- Two lines maximum, ellipsis, max-width 68ch. The band never adds page scroll
  and never captures a selection.
- The only live region is a visually hidden `aria-live="polite"` line whose
  text changes when the sentence changes, not on every word. The visible line is
  `aria-hidden`; the group has a label and each transport button has a name.
- The band owns Pause/Resume and Stop only. Voice, rate, chapter and progress
  stay in the Listen pane. It does not steal keyboard focus.

### Contrast

The band inverts the active theme (`background: var(--ink); color: var(--paper)`)
instead of restyling the reader. The ratios recorded in
`src/components/player/player.css` are:

| Theme | Band text on band surface |
|---|---|
| Sepia | ≈ 15.6:1 |
| Paper | ≈ 16.9:1 |
| Night | ≈ 16.8:1 |

The marked word uses `--accent` with `--accent-ink` (≈ 9:1), which keeps the
word readable where gold-on-paper or gold-on-night would not. On night the
inversion flips to dark-on-light because `--ink` becomes light and `--paper`
becomes dark; no per-theme component branch is needed.
`prefers-reduced-motion` removes the word and button transitions.

### Placement

- Desktop: fixed above the bottom edge of the reading stage, centred inside
  `100vw - var(--rail-width)`, offset 76 px plus the safe-area inset, max 68ch.
- At ≤1023 px: inset 12 px on the left, right and bottom, plus safe-area insets;
  width auto, still capped at 68ch.
- `z-index: 30`. The mobile study sheet (50/55) and the reader dock (60/62)
  cover it rather than stacking under it, and it never paints over the top bar.
- `pointer-events: none` on the band; only the two buttons are interactive
  (`pointer-events: auto`), so selection and page gestures pass through.

### Why the command bridge exists

Astro can give separate `client:only` islands separate copies of a module. If
the caption imported the controller, its `pause()` would call a second
controller copy that owns no reader. The band therefore sends
`rr:tts-command` with `{ command: 'pause' | 'resume' | 'stop' }` and the
controller copy that actually owns the queue handles it. Unknown commands and
malformed details are ignored; the band is an enhancement, never a way to break
the queue.

## EPUB in-page highlight

`EpubReader` also subscribes to `rr:tts-boundary` and calls
`paintSpeechHighlight()` from `src/lib/epub/fonts.ts` on every boundary. It is
best effort by design:

- It only searches the rendered section(s) of the current rendition: the
  sentence first, then the word inside that sentence, then the word alone, then
  the whole sentence.
- The matched range must live in a single text node. A word split by `<em>`, a
  link or other inline markup is a silent fallback to the caption band.
- A missing section, a detached iframe, a section the reader has left, a
  malformed boundary or a range outside the flattened text all return `false`
  without throwing.
- A live, non-collapsed selection suppresses the repaint; the existing mark is
  left alone so removing the span cannot collapse the selection. The band stays
  authoritative.
- The mark is a transient `span.rr-tts-word[data-rr-tts-word]`, styled from the
  reader palette in `src/lib/epub/fonts.ts` and mirrored in
  `src/components/epub/reader.css`. It is not an epub.js annotation, is never
  persisted and never goes through the note/highlight bridge.
- It clears on pause/stop, on every relocation (page or chapter change) and on
  unmount. Pausing clears the mark; resuming repaints on the next boundary.
- PDF has no equivalent: it is a canvas with no stable word nodes, so it gets
  the caption band only.

The derived Markdown book is an EPUB, so it receives the same mark.

## Chat read-aloud

`ReadAloudButton` appears in the footer of assistant messages
(`src/components/chat/MessageBubble.tsx`) and under a completed task's final
answer (`src/components/chat/AgentTaskCard.tsx`). It uses the same controller,
so chat and Listen share one queue and one set of voice/rate settings.

- Text is the same Markdown source the bubble renders, stripped to visible prose
  by `markdownToPlainText()` (headings, quotes, lists, fences, links, emphasis
  and inline code contribute their text, not their punctuation), capped at
  8,000 characters (`READ_ALOUD_MAX_CHARS`).
- No autoplay. A click starts speech; while it plays the same control toggles
  pause/resume. A long press (550 ms) or the separate Stop button stops it.
- A module-level owner id makes exactly one answer the speaking one. Starting a
  second answer replaces the owner and the controller stops the first. A
  natural finish releases the owner; pausing keeps it so the same button
  resumes. Unmounting the owner stops the queue; a sibling's unmount cannot.
- A live button exposes `data-read-aloud-state="speaking" | "paused" | "idle"`
  and `aria-pressed` while playing or paused. Only the owner reads as active.
- Language and voice reuse the Listen settings. If a voice was chosen, its
  `lang` is used; otherwise the UI locale chooses the browser default. The
  toggle's tooltip and accessible name always include `Voice: {language}`, so a
  Spanish answer read by an English voice is visible, not silent.
- No sentence progress, boundary highlight or caption band for chat; Listen is
  the full transport. Starting dictation, sending, opening another thread,
  unmounting the timeline or a route change stops it
  (`src/components/chat/MessageList.tsx`), and the music player keeps ducking
  through `rr:tts-state`.

## Chat dictation

Ask's composer mounts `useDictation()` directly
(`src/components/chat/Composer.tsx`, `src/components/chat/dictation.css`). Notes
mounts the same hook through
`src/components/artifacts/voice/DictationControls.tsx`; there is one recognizer
session per composer, not a page-global one, and the Notes composer's behavior
is unchanged.

### Privacy

- The recognizer is the browser's `SpeechRecognition`/`webkitSpeechRecognition`.
  The app does not record audio, open an `AudioContext`, upload a file or call a
  transcription endpoint. In Chrome the browser sends audio to its speech
  provider to transcribe (the Notes dictation panel says so explicitly); this
  app stores only the resulting text.
- Only committed (`isFinal`) text enters the draft. Interim text is a preview in
  a small live line; it is never sent and never saved.
- Ask appends final chunks to the end of the draft with one space and a guard
  counter so StrictMode, a re-render or an in-flight send cannot duplicate them.
  Notes inserts only the delta at the caret. Nothing auto-sends on silence, a
  final result or the mic button.
- The mic requires a secure context. On plain HTTP it is hidden/disabled with
  one HTTPS explanation; an unsupported browser gets one "type instead" line.

### Stop rules

Dictation stops on:

- send (before the request starts, so a provider failure cannot leave the mic
  live), a disabled composer, or saving a note in the Notes composer;
- unmount;
- the tab becoming hidden;
- `pagehide` and `astro:before-swap` (full navigation and client-side route
  change);
- a terminal recognizer error;
- speech starting: `useDictation` dispatches `rr:dictation-start` when the
  recognizer starts, and the controller stops the queue; conversely, a playing
  queue dispatches `rr:tts-state` with `speaking: true`, which stops dictation.
  The two can never run at once.

`not-allowed` and `service-not-allowed` are terminal and are never retried
automatically: retrying is the infinite permission-prompt loop. Unknown error
codes are terminal for the same reason. A user tap clears the block, which is
how a permission granted in browser settings is picked up. `no-speech` and
`aborted` are normal listening, not failures.

`end` while the session is still wanted restarts the recognizer with a
250 ms → 2 s backoff; a session that dies immediately grows the delay instead of
spinning. `InvalidStateError` from `start()` means the recognizer is already
starting and is ignored.

### Language

The saved BCP-47 tag is `settings['dictationLang']`, with English (US), Español
(España) and Português (Brasil) offered plus the browser default. Both the Notes
composer and the Ask composer show a language select; they write the same row,
so a choice made in one composer is inherited by the other. A live session
restarts on the new language without losing its final text or its clock.

The browser has no automatic spoken-language detection: `SpeechRecognition`
only accepts a BCP-47 tag. With no saved choice the app uses
`navigator.languages[0]` (then `navigator.language`, then `en-US`), which is the
closest thing to "auto" the platform offers. A reader whose system language is
English must pick Español once; the choice is then remembered.

## Tests

Checked in today:

- `tests/unit/dictation.test.tsx` covers interim text never entering the
  committed transcript, one restart per `end`, no retry after `not-allowed`,
  silence on `no-speech`, abort on a hidden tab, unsupported detection and the
  one-space transcript append.
- `tests/e2e/reader.spec.ts` covers the Notes dictation path with a fake
  recognizer: interim stays in the preview, a final chunk reaches the textarea
  and the saved note carries the text.

There is **no checked-in unit coverage yet** for `SpeechReader` boundary math,
the controller's single queue, the caption band or chat read-aloud. That unit
coverage is deferred to the final test plan, alongside the E2E and adversarial
gates.

Deferred map (owned by `plans/plan-final-e2e-adversarial.md`, not by this page):

| Area | Deferred coverage |
|---|---|
| Caption + EPUB mark | E2E with fake speech events: band appears while playing/paused, word/sentence mark paints, band hides on stop |
| Chat read-aloud | E2E: starts one answer, pauses/resumes, stops the previous answer when another starts |
| Chat dictation | E2E: final text appends, interim never sends, unsupported browser hides the mic |
| Boundary math | Property: offsets monotonic and inside the current sentence over 200 generated cases |
| Single queue | Property: at most one active utterance across 100 play/stop/read-aloud interleavings |
| Malformed events | Fuzz: 200 out-of-range/NaN/negative boundary payloads never throw |

Do not treat this page as evidence that those gates ran. The normal gate remains
`npm test`, `npx tsc --noEmit` and `npm run build` once the final plan creates
the missing specs.

## Gotchas

- **Never construct `new SpeechReader` in a component.** Use the controller.
  A second reader creates a second browser queue, which is the exact bug the
  controller exists to prevent.
- **Never import the controller into `SpeechCaption`.** Use the window events.
  Astro island module copies are why the command bridge exists; calling
  `pause()` on a copied module addresses a queue that owns nothing.
- **`speaking` means playing, not "has text".** The caption is also visible
  while paused, but music stops ducking on pause. Do not use `speaking` as a
  visibility flag.
- **The `word` field is a flag, not render text.** Render the sentence slice
  from `charIndex`/`charLength`; otherwise a bad event can display text the
  engine never spoke.
- **Offsets are UTF-16 indexes into the sentence.** Clamp before slicing;
  `splitCaptionBoundary()` and `paintSpeechHighlight()` already do.
- **Pause restarts the sentence, not the word.** Do not promise word-level
  resume; the cursor deliberately stays at the part boundary.
- **`resume()` does not start an idle queue.** A new chapter or answer uses
  `play()`/`speak()`.
- **The EPUB mark is never an annotation.** Do not route it through the note
  bridge, persist it, or reuse the `rr-hl` highlight class. It must disappear on
  relocation and teardown.
- **PDF gets no in-page word mark.** The caption band is the contract; adding a
  canvas overlay would fake word nodes that do not exist.
- **One chat answer owns the queue.** The owner id is module-level on purpose.
  A per-message audio element or a second controller would double-speak.
- **A denied microphone is not retried.** Only a new user tap may try again;
  an automatic retry loop is a permission-prompt loop.
- **Ask has no dictation language picker.** It inherits `settings['dictationLang']`
  written by the Notes picker, falling back to the browser language. Do not add
  a second preference key.
