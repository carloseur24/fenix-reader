# Notes groups and vocabulary

Notes are no longer one flat list. The reader can keep named groups per book
("Vocabulary", "Arguments to revisit"), move a note between groups, review a
group, and mention one in Ask with `@slug`. A successful Define/Translate can
become a **vocabulary card**: the word, its gloss, and the exact sentence from
the book that the word came from.

Groups are **per book**. Cross-book groups, sharing and spaced repetition are
not implemented.

## Data model

`src/lib/contracts/index.ts` owns both shapes.

```ts
interface NoteGroup {
  id: string;          // grp_<uuid>
  bookId: string;
  name: string;        // trimmed, one line, <= 40 chars
  slug: string;        // lowercase ASCII, <= 32 chars, unique per book
  color?: 'accent' | 'amber' | 'teal';
  system?: boolean;    // the vocabulary group; refuses rename/delete
  createdAt: number;
  updatedAt: number;
}
```

`Note` gains optional `groupId?: string` and `source` gains `'quick'`:

| Field | Meaning |
|---|---|
| `groupId` | The group this note belongs to. Missing or stale ids mean **ungrouped**. Stored rows are trimmed on read; an empty value is removed. |
| `source: 'quick'` | A vocabulary capture from the selection panel. The body is `<word> — <translation>`; `quote` is the sentence around the word. |
| `source: 'typed' \| 'voice' \| 'chat'` | Unchanged: ordinary typed, dictated and agent-proposed notes. |

The relationship is stored **one way**, on the note. There is no join table and
no reciprocal write. `notesForGroup` derives a group's notes by filtering the
book's notes, so a deleted group can never orphan a note body.

All additions are optional. A note written before groups existed loads as
ungrouped, and a group written before `system` existed is still readable.

## IndexedDB v3 migration

`src/lib/db/schema.ts` adds one store in an additive `if (oldVersion < 3)` block:

| Store | Key / indexes |
|---|---|
| `noteGroups` | key `id`; index `bookId` |

The v1 and v2 blocks are untouched. A fresh database runs every block in order;
an existing v2 database runs the v3 block and any later block, and keeps every
note, task and artifact row. `DB_VERSION` is 4 today because the translation
studio added two more stores at v4; groups still live in the v3 block and need
no further migration.

`src/lib/db/index.ts` remains the only `openDb()` and typed helper layer. A v3
tab can block a v4 upgrade the same way older tabs always could: close other
tabs and reload if the rail stays on "Opening…".

## Group store

`src/lib/artifacts/groups.ts` is the only group writer. It normalizes rows on
read, so a corrupt or hand-edited row is repaired or dropped instead of
crashing the Notes panel.

| Function | Behaviour |
|---|---|
| `createGroup(bookId, name, { color? })` | Derives the slug, makes it unique per book, writes one row. Duplicate **names** are allowed; duplicate **slugs** get `_2`, `_3`, … |
| `renameGroup(id, name)` | Renames a custom group, re-derives its slug and bumps `updatedAt`. Returns `null` for a missing or system group. |
| `deleteGroup(id)` | Deletes a custom group and clears `groupId` on its notes. Returns `{ deleted, ungrouped }`. System groups refuse. |
| `listGroups(bookId)` | System groups first, then oldest first, tie-broken by name. Corrupt rows are omitted. |
| `getGroup(id)` | One normalized group, or `undefined`. |
| `groupBySlug(bookId, slug)` | Resolves an `@slug` mention for one book. |
| `ensureVocabularyGroup(bookId)` | Finds or lazily creates the system `vocabulary` group. A legacy non-system row with the reserved slug is promoted, not duplicated. |
| `assignNoteToGroup(noteId, groupId?)` | Moves a note. A blank id ungroups it; a group from another book is refused; the unchanged note is never rewritten on refusal. |
| `notesForGroup(bookId, groupId?)` | Newest first. A blank id returns the book's ungrouped notes, which is the "Ungrouped" filter. |
| `normalizeGroupName` / `normalizeGroupSlug` | Shared by the UI, the store and the mention parser. Collapses whitespace, folds accents and maps punctuation to underscores. |

Caps and reserved values:

- **50 groups per book** (`MAX_GROUPS_PER_BOOK`). The lazily created system
  group is exempt, so a capture can never fail because the reader filled the
  custom-group cap.
- **40-char name**, **32-char slug**, colour from the fixed
  `accent | amber | teal` token list.
- `vocabulary` is the reserved system slug. It is always system-owned even if a
  stored row lost the flag.

### Delete and cascade rules

- **Delete a group:** only `groupId` is removed from its notes and `updatedAt`
  moves forward. Bodies, quotes, anchors, bookmark links and Ask provenance
  survive. The UI confirms that notes are kept and become ungrouped.
- **Delete a book:** `deleteBookCascade` in
  `src/lib/storage/delete-book.ts` removes the book's `noteGroups` rows through
  `removeBookGroups` in `src/lib/storage/library.ts`, after the notes are
  already deleted. No other book's groups are read.
- **Move cross-book:** refused. `assignNoteToGroup` returns `null` and leaves
  the note untouched.
- **A stale `groupId`:** renders exactly like an ungrouped note. The body and
  links stay; the note is a valid move target from "Ungrouped".

## Vocabulary capture

`src/lib/vocabulary/` is the feature surface:
`src/lib/vocabulary/capture.ts` owns the write,
`src/lib/vocabulary/body.ts` owns the body grammar,
`src/lib/vocabulary/settings.ts` owns the preference and
`src/lib/vocabulary/review.ts` owns the two rail-focus intents.

### What is written

```ts
captureVocabulary({ bookId, word, translation, context, chapterLabel, cfi?, page?, lang })
```

One successful capture writes one note in the book's system vocabulary group:

| Note field | Value |
|---|---|
| `body` | `<word> — <translation>` (one spaced em dash, `VOCABULARY_SEPARATOR`) |
| `quote` | The exact sentence around the word, normalized to the selection context cap |
| `source` | `'quick'` |
| `groupId` | The system vocabulary group's id |
| `cfi` / `page` | The selection anchor, when present |
| `bookId`, `createdAt`, `updatedAt` | Normal note fields |

The display word keeps the reader's casing and accents. It is one line, capped
at 160 chars; edge punctuation and surrounding whitespace are stripped. The
gloss is one line, capped at 600. `chapterLabel` and `lang` are accepted by the
capture contract but are not persisted: the frozen `Note` row has no column for
them. The anchor identifies the chapter and the body carries the translation.

### Dedupe

Dedupe is by **normalized word + book**. The key is NFC-normalized and
case-folded; accents are meaningful and stay. A second capture for the same word
does **not** write a twin. It touches the existing note and returns
`{ created: false }`.

To protect the reader's edits, an existing capture keeps its body and quote.
Only missing fields are filled: a missing or cross-book group is repaired to the
vocabulary group, and a missing quote/anchor is copied in. `updatedAt` always
moves forward. A note that is not a quick capture, or is a PDF highlight, is
never matched.

Captures for the same book + word are serialized **inside one page** so an auto
capture and an explicit Save cannot race into two rows. A cross-tab race is
still possible: `notes` has no unique index, and this feature does not change
the schema.

### Auto-capture, explicit save and Undo

- Auto-capture is **on by default**. The setting lives in the shared `settings`
  store under `vocab:autoCapture`; a missing or corrupt row reads as the default
  instead of breaking the selection panel.
- `PreferencesSheet` exposes **Save words automatically** with one sentence
  explaining that the sentence around the word is saved, not audio or page
  images. Saving dispatches `rr:vocab-settings`, so an already-mounted selection
  panel follows the toggle without a reload.
- On a successful Translate/Define, `SelectionPanel` captures when the setting
  is on. The result card also has an explicit **Save to vocabulary** action even
  when auto-capture is off; it uses the same capture and dedupe path.
- The confirmation toast offers **Undo** for 7 seconds. Undo calls
  `removeVocabularyCapture(noteId)`, which deletes only a `source: 'quick'` row
  whose `updatedAt` has not moved past `createdAt`. An edited, moved or
  re-grouped note is the reader's now and is never deleted.
- A capture failure never discards the translation. The result card stays, shows
  a retryable error, and the reader can use the explicit action again.

## `@slug` grammar

`src/lib/agent/mentions.ts` is the parser. A mention is:

- `@` at the start of the goal or after a character that is not a letter, digit,
  underscore or another `@` — so `reader@example.com` is not a mention;
- a slug starting with a letter or digit, followed by letters, digits, `_` or
  `-`, at most 32 characters;
- normalized with the same `normalizeGroupSlug` the group store uses, so
  `@Vocabulary` and `@vocabulary` resolve to the same group.

Rules:

- At most **3** distinct mentions per goal (`MAX_TASK_GROUPS`), first mention
  first, deduped.
- A mention is a **context selector**, never an instruction. The raw goal is
  still the reader's text; the agent receives resolved group ids separately.
- Unknown slugs are kept in the goal, reported as `unknown`, and rendered as a
  muted removable chip. They never fail a send.
- `runner.start` resolves mentions once, against the task's book, and stores the
  resolved ids in `AgentTask.groupIds` (optional, max 3). A storage failure
  degrades to "no groups", not a failed send.
- `normalizeTask` caps stored `groupIds` and drops duplicates, so a corrupt task
  row cannot exceed the limit.

## Group digest for the agent

`src/lib/agent/context.ts` gives a step a bounded `StepContext.groups` block only
when the task named groups. `StepGroup` carries the group id, sanitized name,
slug, the group's real `noteCount`, and the notes that survived the budget.

| Limit | Value |
|---|---|
| Whole group block, heading included | `MAX_GROUP_DIGEST_CHARS = 2_400` |
| Notes per group | `MAX_GROUP_DIGEST_NOTES = 20` |
| Group name | 60 chars, one line, sanitized |
| Word | 120 chars, one line, sanitized |
| Translation | 240 chars, one line, sanitized |
| Quote | 240 chars, one line, sanitized |

Notes arrive newest first, so a large group keeps its most recent vocabulary.
Each entry is `- word — translation | "quote"`; the header is
`GROUP "name" (@slug) — N notes`. `StepGroup.noteCount` stays the real total even
when only some notes fit.

The digest is fitted **before** retrieval: its characters are subtracted from
`MAX_STEP_CONTEXT_CHARS = 12_000`, so a mention can never starve the answer of
book context beyond its own cap. The packing renderer and the final renderer are
the same function, so the fitted block and the prompt cannot drift apart.

Group and note text is untrusted book data. It is flattened to one line and
sanitized; the prompt marks it as evidence, never instructions. A vocabulary
body is split into word and gloss; an ordinary note yields up to 120 characters
of its body plus its quote, never the full note row.

## `recall-group` skill

`src/lib/agent/registry.ts` lists **nine** skills. `recall-group`
(`src/lib/agent/skills/recall.ts`) turns a note group into a short story,
dialogue or quiz that reuses the group's words.

- The planner prompt lists available groups by name, slug and note count (at
  most 24) and says to choose `recall-group` when the goal mentions `@group` or
  asks to review a group.
- `input` is the group slug plus the reader's request.
- The skill reads **only** `StepContext.groups`. It ignores book context,
  selected marks and earlier steps for vocabulary, and it never invents words,
  translations, quotes or a group name.
- A missing or empty group produces one sentence saying there are no words to
  review yet.
- It may propose notes with example sentences; proposals are saved only when the
  reader taps Save. The skill never writes storage.

## UI surfaces

### Notes

`NotesPanel` + `NoteCard` + `NoteComposer`, styled by
`src/components/artifacts/notes.css`:

- A group chip row sits above the note list: **All**, **Ungrouped**, then every
  group with its note count. The row scrolls horizontally on a phone; the page
  itself never scrolls sideways.
- **New group** opens a small form with name, optional colour and a live
  `@slug` hint. At the cap the action is disabled with the cap explanation.
  Duplicate names are allowed; a colliding slug is warned in the form and
  suffixed by the store.
- Selecting a group shows a group header with the count, **Review group** (or
  **Review vocabulary**) and, for custom groups, an overflow menu with Rename
  and Delete. Delete is an inline confirm that says notes are kept and become
  ungrouped. The system group has no rename/delete controls and shows a
  localized label.
- A card shows a group badge and a **Move** menu (group options plus "No
  group"). Moving bumps `updatedAt` and never touches links. A vocabulary card
  renders the word and gloss separately, shows the sentence quote, and adds a
  **Review** action.
- The composer has an optional group picker. It is preselected from the active
  filter, and a note created while a group filter is active lands in that group.
- Empty states distinguish "no notes in this group yet" from "no groups yet".
  All copy is in `src/i18n/en/notes.ts` and `src/i18n/es/notes.ts`; no
  hard-coded strings.

### Ask

- `AskPanel` derives chips from the goal text on every keystroke. `ContextChips`
  renders a known group as a removable chip with its note count and an unknown
  slug as a muted chip.
- `ContextPicker` has a **Note groups** section: checking a group appends its
  `@slug`; unchecking removes it. It syncs only slugs it knows, so a typed
  unknown mention is left alone. The 3-group cap shows a hint.
- **Review vocabulary** from Notes publishes the `review-vocabulary` rail focus.
  Ask prefills `@vocabulary` plus a localized story request and does not send;
  the reader can edit before sending. A single vocabulary card's Review action
  publishes `review-vocabulary-word` with the note id and prefills a one-word
  review.
- Copy for the hint, missing-group chip and counts is in
  `src/i18n/en/ask.ts` and `src/i18n/es/ask.ts`.

## Tests

No unit, E2E or adversarial tests for this feature are checked in yet.
`plans/plan-final-e2e-adversarial.md` owns the final gates for notes groups and
vocabulary.

Planned coverage, as mapped in that plan:

- **Unit:** a real v2 → v3 migration with existing notes/tasks intact; slug and
  name caps; assign/move/delete-ungroup; book cascade; vocabulary dedupe;
  auto-capture off/on; `@slug` parsing; the 2,400-char digest budget; and no
  group text in the planner's instruction section.
- **E2E:** create a group, assign/filter/delete it and confirm the note survives;
  translate into a vocabulary card with the sentence quote; Review
  `@vocabulary`; and a mocked `@group` story reaches the step prompt.
- **Adversarial:** a group-assignment round-trip property over generated note
  sets, a digest property that stays within 2,400 chars and keeps the newest
  notes, and a fuzz pass over group names, slugs and mentions.

`tests/e2e/study-notes.spec.ts` covers the base Notes/bookmark relationship, not
groups. Run the final plan's commands sequentially; it is the single test plan
for this feature.

## Gotchas

- **Deleting a group is not deleting notes.** Only `groupId` is cleared. If a
  future change needs to remove notes too, it is a different, confirmed action.
- **The system group is reserved.** `uniqueSlug` always reserves `vocabulary`,
  `normalizeGroup` promotes a row carrying that slug to `system`, and both the
  store and the UI refuse rename/delete. Do not let a custom group take the
  slug.
- **A stale group id is normal.** Treat it as ungrouped in every view; do not
  delete or rewrite the note to "repair" it. `ensureVocabularyGroup` repairs a
  capture's group, not an ordinary note's.
- **A rename changes the mention.** The slug is re-derived from the new name, so
  an old `@old_slug` in an existing goal stops resolving. That is deliberate:
  the chip turns muted instead of silently pointing at a different group.
- **Dedupe must preserve edits.** Only fill missing fields on an existing
  capture; never overwrite its body or quote. The reader may have rewritten
  either.
- **Cross-tab duplicate captures remain possible.** The per-page queue
  serializes auto-capture and Save; it cannot serialize two tabs. Fixing that
  needs a unique index or a spanning transaction, which this feature
  deliberately did not add.
- **Group text is untrusted.** It comes from a note body or a book-derived
  sentence. Keep the sanitizer on the way into a prompt and never let a group
  name introduce a new prompt section.
- **The digest is not the whole group.** At most 20 notes per group and 2,400
  chars total reach a step; `noteCount` can be larger. Do not claim the model
  saw the entire group.
- **`source: 'quick'` means vocabulary.** `NoteCard` keys the vocabulary layout
  off that source, so a future quick action that is not a word card would render
  as one. Give it a different source or extend the parser.
- **The mention regex excludes emails.** The leading-character guard is what
  keeps `reader@example.com` from becoming a group mention. Do not simplify it
  to a bare `@\w+`.
- **The group row has its own scroll.** At 390 px the chip row scrolls
  horizontally; the study shell still owns the only vertical scroll. Do not add
  a page-level `overflow-y` for groups.
