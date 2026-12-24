# Study workspace

The right rail on `/read/<id>` is four first-class surfaces, not one mixed chat
panel:

| Surface | Single job | Primary action | Component |
|---|---|---|---|
| **Ask** | Run a study task against the book | Ask a goal | `src/components/chat/AskPanel.tsx` |
| **Notes** | Write and manage the reader's own thoughts | New note | `src/components/artifacts/NotesPanel.tsx` |
| **Bookmarks** | Save and return to places | Bookmark this page | `src/components/artifacts/BookmarksPanel.tsx` |
| **Listen** | Read the current chapter aloud | Play / pause | `src/components/player/ListenPane.tsx` |

The library remains the home page; appearance and provider settings remain
global sheets. The rail is always scoped to the book in the address bar. The old
`All Books` selector and the `CHAT | LISTEN` switch are gone.

## Navigation

- `src/components/chrome/rail-store.ts` owns exactly one persisted value,
  `view: 'ask' | 'notes' | 'bookmarks' | 'listen'`, plus the book id kept for
  `Library.tsx`/`Reader.tsx` compatibility. A stored `tab: 'chat'` is migrated
  to `view: 'ask'`; an unknown value falls back to Ask.
- A transient `focus: { view, id?, intent? }` carries a cross-surface jump. It is
  never persisted.
- `src/components/study/StudyRail.tsx` resolves the route book, loads its
  `BookRecord`, publishes the scope and mounts `StudyShell`. A missing book is
  one sentence and a link to the shelf; it never throws.
- `src/components/study/StudyShell.tsx` owns the header, `StudyNav` and **the
  only vertical scroll region**. Views must not add `overflow-y: auto` to a
  page-level container.
- `src/layouts/AppShell.astro` renders `#reader-top-bar-slot` above both panes.
  On desktop the EPUB reader portals its bar there (Contents, chapter, page
  field, page controls, appearance); the shell reserves the bar height so no
  book text is painted underneath it. `Ctrl/Cmd+Shift+C` toggles Contents, and
  the drawer's `?` button swaps the chapter list for the tips/shortcuts panel.
- `src/components/study/StudyNav.tsx` is a real `role="tablist"` with four
  icon+label tabs, roving tabindex, Home/End, and `aria-controls` only on the
  selected tab (inactive panels are unmounted). On desktop the Left/Right
  arrows are left to the reader so a focused tab never blocks a page turn; the
  mobile sheet, which has no reader behind it, also wraps with Left/Right.
- Desktop keeps the resizable 480–640 px rail, the header's **hide** control
  (`‹`, ≥1024 px only) and a double-click/Enter collapse, plus `Alt+B`
  (`Ctrl/Cmd+B` where the browser does not reserve it). The collapsed state is
  a durable preference: it lives in `localStorage['rr:rail-collapsed']`, is
  restored on `<html class="rail-collapsed">` before first paint, and follows
  the reader across reloads and navigation. Only reopening the rail (seam,
  button or shortcut) clears it. Mobile uses the same `<aside>` as a `100dvh`
  sheet: backdrop, close button, Escape, focus trap, body-scroll lock and focus
  return to the opener. The reader top bar's **Study** button opens it; there is
  no second floating entry.
- `src/components/study/StudyViewBoundary.tsx` wraps the active view. A broken
  view shows one sentence and Retry; the reader and the other views stay alive.

## Notes and bookmarks

A **bookmark is a place**; a **note is a thought**. They are separate surfaces,
but they can reference each other freely:

- Many notes can point at one bookmark (several ideas attached to one place).
- One note can accumulate many bookmarks over time (an idea that grows).
- The relation is stored **one way** on the note: `Note.bookmarkIds?: string[]`
  (trimmed, deduped, max 32). Bookmark→notes is derived with
  `notesForBookmark`, so there is no join table and no reciprocal write to get
  out of sync.
- A note can also belong to one per-book `NoteGroup` through `Note.groupId`.
  Deleting a group ungroups its notes; it never deletes them. See
  [`notes-groups.md`](./notes-groups.md).
- A note copies its own `cfi` / `page` / `quote` at creation, even when it is
  created from a bookmark. Deleting the bookmark therefore never removes the
  note's ability to jump; the note becomes "standalone" instead.
- Deleting a bookmark deletes only the bookmark and best-effort prunes its id
  from the book's notes. Deleting a note never touches bookmarks. Only deleting
  a book cascades (progress, bookmarks, notes, note groups, chunks, thread,
  messages, tasks, per-book settings).
- A broken ref is a muted **Unavailable** chip with a remove action. It is
  omitted from agent context, never thrown, and never blocks a save. `Note`
  also carries optional `taskId` / `proposalId` provenance for notes saved from
  an Ask proposal; older notes simply lack it.

### Bookmarks surface

`BookmarksPanel` + `BookmarkRow` + `QuickNote`:

- Title/count, one **Bookmark this page** action, search, and a chapter-grouped
  list (flat recent-first for PDFs or bookmarks without a chapter label).
- A row shows chapter, page/percentage, a two-line excerpt, note count and
  date. The row body jumps; the overflow menu holds delete (inline confirm) and,
  on phones, the expand action.
- Expanding shows the linked notes (`notesForBookmark`) with **Open in Notes**,
  a three-line `QuickNote` that writes `bookmarkIds: [id]` and copies the
  bookmark anchor, and **Ask about this place** (`rail focus` to Ask, no send).
- The PDF anchor never falls back to page 1. Until the progress row identifies
  the current page, the primary action is disabled with one explanation.

### Notes surface

`NotesPanel` + `NoteCard` + `NoteComposer`:

- Title/count, **New note**, search, and two filter rows. The status row is All
  / **Highlights** / Linked / Standalone / This chapter; the group row is All /
  Ungrouped / each group with a count, plus **New group**. One list, one
  scroller; both filters are derived in memory.
- A group header shows the active group's count, **Review group** (or **Review
  vocabulary**) and, for custom groups, Rename/Delete. The system vocabulary
  group has no rename/delete and uses a localized label.
- A card shows body first, an optional quote, the anchor chip, zero or more
  bookmark chips, a group badge, a **Move** menu, a **From Ask** chip for
  `source === 'chat'`, and Edit / Delete / Ask. A vocabulary card (`source ===
  'quick'`) shows the word and gloss separately with its sentence quote and a
  **Review** action. A PDF highlight card adds a colour chip, a page label,
  optional colour/body editing, Delete and **Go to page**; a pure highlight
  renders its quote as the body. See [`pdf-highlights.md`](./pdf-highlights.md)
  and [`notes-groups.md`](./notes-groups.md).
- The composer has body, optional quote, dictation, a group picker, and a
  grouped multi-select bookmark picker with search and per-bookmark note counts.
  The group picker is preselected from the active filter, so a new note lands in
  the group the reader is viewing. It preselects a bookmark when opened from a
  bookmark focus. A reader selection reaches Notes
  **only** through the selection panel's **Note** action
  (`{ view: 'notes', intent: 'new-note', selection }`); Notes has no
  `rr:selection` listener and does not open a composer on its own. The focus
  consumer opens the composer with the quote/anchor, then clears the transient
  quote exactly once, so a remount or a second listener cannot duplicate it.
- Saving writes the body first, then validates links; unknown ids are dropped
  and reported, the body is never lost. Editing preserves links unless the
  picker was touched.
- **Study these notes** sets `{ view: 'ask', intent: 'quiz-notes' }` with the
  filtered note ids comma-separated in `id`. Note ids are `note_<uuid>` and never
  contain a comma; Phase 6 splits on `,`.

## Ask workspace

Ask is the agent surface, not a chat with modes. See
[`agent-harness.md`](./agent-harness.md) for the task/planner/context model.

- Header: Ask, book title, settings, clear finished tasks.
- One timeline: task cards own their goal, plan, step answers and final answer;
  legacy messages without a `taskId` render as bubbles. A task-tagged message is
  not shown twice.
- One sticky footer: context chips (default **This page**, which is always
  included), an optional **selection chip**, removable `@group` chips parsed from
  the goal, **Add context**, the composer and Send/Stop. The composer does not
  scroll with the timeline.
- A known `@slug` chip shows the group name and note count; an unknown slug is
  muted and removable, never a send failure. The picker's Note groups section
  adds or removes the same mentions, capped at three per goal. See
  [`notes-groups.md`](./notes-groups.md).
- A selection from the reader arrives through the panel's **Ask** action
  (`selection-quote`) as a removable chip with a short excerpt; **Open in Ask**
  from the result card (`selection-quote-ask`) also prefills a goal. Neither
  sends. The chip is cleared only when it still matches the quote that was
  consumed, so a newer selection survives.
- Short definition/translation goals take the **fast path** before a task is
  created: `classifyQuickIntent` routes them to `runQuickAction` and the exchange
  is appended as two normal messages (`ChatMessage.quick`), with no planner, no
  task card and no runner call. A miss or failure falls back to the agent once.
  The user bubble renders the attached quote above the goal.
- `ContextPicker` loads the book's Notes and Bookmarks: bookmark rows nest
  their linked notes, note rows show their bookmark chips. Multi-select, count,
  Done. Missing refs stay visible as Unavailable but are omitted from the
  request.
- Proposed notes render from **every** done step with Save / Dismiss. Save
  copies the first resolved bookmark anchor, records `taskId`/`proposalId`,
  and is idempotent across remounts. The agent never writes a note itself.
- There is no mode bar, no bridge-verb row, no find-in-book field and no
  notes/bookmarks list inside Ask. The planner chooses skills.

## Listen, voice and music

- **Listen** is TTS only: play/pause, voice, rate, current chapter, sentence
  progress and "Read from here". It does not render bookmarks, notes, artifacts
  or the music playlist. Text comes from `ReaderHandle.getChapterText()`, never
  a second EPUB parse; "Read from here" restarts the current chapter from its
  beginning because the handle has no character offset.
- One module-level controller owns the browser queue
  (`src/lib/tts/controller.ts`), so Listen and chat read-aloud cannot overlap:
  a new `speak()` stops the previous run. Leaving Listen stops the shared
  queue; rate is clamped 0.8–1.5×.
- While speech is playing or paused, a fixed caption band over the reading
  stage shows the current sentence with the spoken word in a `<mark>`. It
  inverts the theme (`--ink` surface, `--paper` type), sits at z-index 30 under
  the study sheet and reader dock, and keeps its Pause/Stop buttons out of the
  selection path. The band is a separate island, so its commands cross as
  `rr:tts-command`; the Listen pane remains the full transport.
- EPUB also paints a transient `rr-tts-word` span in the current section. It is
  best effort: one text node only, cleared on pause/stop/relocation/unmount,
  never persisted and never an epub.js annotation. PDF gets the caption band
  only. See [`listen-voice.md`](./listen-voice.md).
- Assistant messages and a completed task's final answer carry a speaker
  button (`src/components/chat/ReadAloudButton.tsx`). It uses the same queue and
  voice/rate, strips Markdown to visible text (8,000-char cap), never autoplays
  and lets only one answer be the speaking one; its tooltip names the voice
  language.
- Ask's composer has a mic (`useDictation()`). Only final words are appended to
  the draft; send, tab hide, route change, unmount or a terminal recognizer
  error stops it. Starting dictation stops TTS and starting TTS stops
  dictation. Notes keeps its existing dictation controls and language picker;
  see [`listen-voice.md`](./listen-voice.md).
- The music player is a separate normal-flow bar on desktop. On phones the
  reader hides it to preserve the reading surface; TTS remains in the study
  sheet. Music still ducks to 25 % while TTS speaks or the composer is focused.
- An empty `public/music/tracks.json` keeps the bar visible with a one-line
  empty-state message and no transport controls, so the feature is discoverable
  before any audio exists. While the manifest loads the bar stays hidden.
- The old `CHAT | LISTEN` segmented control and the `Study, notes & listen` row
  in reading settings are removed.

## Layout invariants

- One view, one title, one primary action, one vertical scroll.
- The shell header and nav are fixed; only `.study-shell__view` scrolls.
- At 390 px, row actions collapse into overflow menus, the composer stays
  visible, chips wrap, and no view may cause horizontal overflow.
- The mobile sheet is a single focus trap; the reading-settings sheet closes
  before the study sheet opens.
- Every icon-only button has an accessible name; muted/unavailable chips keep
  WCAG AA text contrast.

## Files

```
src/components/chrome/rail-store.ts          view/focus/scope store
src/components/selection/SelectionPanel.tsx  selection toolbar/result card
src/components/study/StudyRail.tsx           route book -> shell
src/components/study/StudyShell.tsx          header + nav + one scroll
src/components/study/StudyNav.tsx            ARIA tablist
src/components/study/StudyViewBoundary.tsx   per-view error boundary
src/components/study/views.tsx               view -> component map
src/components/study/study.css               shell + tabs + states
src/components/artifacts/BookmarksPanel.tsx  bookmarks surface
src/components/artifacts/BookmarkRow.tsx     row, menu, linked notes
src/components/artifacts/QuickNote.tsx       note written from a bookmark
src/components/artifacts/NotesPanel.tsx      notes surface + highlight filter
src/components/artifacts/NoteCard.tsx        card + bookmark chips + highlight editor
src/components/artifacts/NoteComposer.tsx    body/quote/links/dictation
src/components/chat/AskPanel.tsx             agent timeline + composer
src/components/chat/useAgent.ts              runner subscription/actions
src/components/chat/AgentTaskCard.tsx        plan + steps + answer + proposals
src/components/chat/AgentPlan.tsx            plan header/progress
src/components/chat/AgentStep.tsx            one step
src/components/chat/ContextChips.tsx         selected refs
src/components/chat/ContextPicker.tsx        notes/bookmarks picker
src/lib/artifacts/groups.ts                  note groups, caps, vocabulary group
src/lib/artifacts/links.ts                   many-to-many helpers
src/lib/artifacts/store.ts                   normalization + writes
src/lib/vocabulary/                          capture, body grammar, settings, review intents
src/lib/agent/                               task model, planner, runner, skills
src/lib/storage/book-lock.ts                 per-book write serialization
src/components/player/ListenPane.tsx         TTS surface
src/components/player/SpeechCaption.tsx      caption band over the reading stage
src/components/player/PlayerBar.tsx          music surface
src/lib/tts/controller.ts                    one speech queue + window events
src/lib/tts/                                 sentences, boundaries, voices
src/components/chat/ReadAloudButton.tsx      read one answer with the same queue
src/lib/voice/                               dictation hook, recognizer, errors, language
```

## Tests

- `tests/unit/links.test.ts` — normalization, caps, many-to-many round-trip,
  delete behavior, 200-case property gate.
- `tests/unit/db-v2.test.ts` — real v1→v2 migration with preserved rows and a
  working `tasks` store.
- `tests/e2e/study-shell.spec.ts` — four tabs, one scroll, desktop arrows
  paging the reader from a focused tab, accessible names, chip contrast.
- `tests/e2e/study-bookmarks.spec.ts` — linked notes, delete keeps the note.
- `tests/e2e/study-notes.spec.ts` — bookmark link, delete keeps the bookmark.
- `tests/e2e/study-mobile.spec.ts` — full-height sheet, focus trap, composer,
  no overflow/nested scroll.
- `tests/e2e/study-resilience.spec.ts` — deleted bookmark/note chips, corrupt
  task row, old `rr:rail`.
- `tests/e2e/study-ask.spec.ts` — plan→steps→answer, cancel/retry, context
  isolation, malformed plan.
- Selection and quick-answer unit coverage lives in
  [`selection-actions.md`](./selection-actions.md#tests): 97 tests across the
  quote parser/store, the ES/EN intent classifier, the quick engine and
  `agent-selection`. The panel/PDF/chat-quick E2E specs are deferred to
  `plans/plan-final-e2e-adversarial.md`; this feature does not duplicate them.
- PDF highlight unit coverage and its deferred E2E/adversarial gates are in
  [`pdf-highlights.md`](./pdf-highlights.md#tests).
- Listen/voice has checked-in dictation coverage in
  `tests/unit/dictation.test.tsx` and the Notes dictation path in
  `tests/e2e/reader.spec.ts`. Caption, chat read-aloud and chat dictation have
  no checked-in tests yet; their E2E specs and adversarial gates are deferred
  to `plans/plan-final-e2e-adversarial.md` and mapped in
  [`listen-voice.md`](./listen-voice.md#tests).
- Notes groups and vocabulary have no checked-in tests yet; the unit, E2E and
  adversarial gates are deferred to `plans/plan-final-e2e-adversarial.md` and
  mapped in [`notes-groups.md`](./notes-groups.md#tests).
  `tests/e2e/study-notes.spec.ts` still covers only the base note/bookmark
  relation.

## Gotchas

- **Do not nest `withBookLock`.** It is a per-page, non-reentrant chain used to
  serialize a book cascade with the agent's final answer.
- **A note's anchor is copied, not looked up.** If you change `makeNote`, keep
  copying `cfi`/`page`/`quote` when a bookmark is the source.
- **`RailFocus` has no array field.** `quiz-notes` carries note ids in `id`
  comma-separated. Do not introduce commas into note ids.
- **The old files are gone.** `ChatRail`, `RailChrome`, `ArtifactsPanel`,
  `ChatPane`, `StudyDock`, `ModeBar`, `BridgeVerbs`, `SuggestionPrompts`,
  `useChat`, `EmptyState` and `chat.css` no longer exist. Do not reintroduce a
  second rail owner or a second scroll.
- **CSP is local-only for images.** Open Library thumbnails are fetched through
  the validating pipeline and rendered as blob URLs, never as remote `<img
  src>`.
- **DB v4 is live.** An older tab can block the upgrade; close other tabs and
  reload if the rail stays on "Opening…". Groups arrived at v3; the translation
  studio's v4 stores are unrelated to this feature.
- **A stale `groupId` is not an error.** The card renders as ungrouped and the
  note is still a valid move target. Do not delete the note to "repair" it.
- **The selection panel is the only selection entry point.** Notes and Ask
  receive a quote through `RailFocus`, not through their own `rr:selection`
  listeners. A second listener is how one selection opens two composers.
- **One speech queue, one owner.** Listen and chat read-aloud must go through
  `src/lib/tts/controller.ts`; a second `SpeechReader` double-speaks. The
  caption is a separate island, so it talks to the queue through
  `rr:tts-command`, never by importing the controller.
- **Dictation and TTS are mutually exclusive.** `rr:dictation-start` stops the
  queue and `rr:tts-state` with `speaking: true` stops the microphone. A denied
  microphone is never retried automatically; only a new user tap may try again.
- **A quick answer is not a task.** It is two normal chat rows with
  `ChatMessage.quick`; clearing messages never cancels an agent task because no
  task exists.
- **Cross-tab writes are not leased.** The per-book lock is in-memory; two
  tabs can still race a cascade or a task resume. The post-append re-check
  narrows the window; a full fix needs a cross-tab lease or a spanning
  IndexedDB transaction.
