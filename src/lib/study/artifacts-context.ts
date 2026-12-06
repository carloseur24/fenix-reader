/**
 * The reader's own production as study context.
 *
 * A shelf of notes must never starve retrieval, so this module owns a budget
 * that is spent *before* the passage slots are considered:
 *
 *   - notes:      3,000 chars, newest first (their body is the signal);
 *   - bookmarks:  2,000 chars, newest first (the place they saved);
 *   - rows:       5,000 chars + ~300 for the header = a block of ≤ 5,300,
 *                 about 1,330 tokens.
 *
 * `buildArtifactDigest` runs to completion regardless of the book's chunk
 * table; `mergeArtifactContext` then places the digest ahead of the
 * `PASSAGES FROM THE BOOK` block. The retrieval budget in `retrieval.ts`
 * (24,000 chars) is therefore untouched: a reader with 200 notes still gets
 * the same passage allocation as a reader with none.
 *
 * The digest tags every row `[N1]`/`[B1]`. The model is told to end a sentence
 * with that tag when it uses one, which is how `ChatMessage.refs` is filled
 * without inventing a second citation grammar. `artifactRefsFromAnswer` maps
 * the tags back to the frozen artifact ids.
 *
 * Every function degrades: a missing outline, a note whose CFI no longer
 * resolves, an empty set — all produce text or `[]`, never an exception.
 *
 * No browser API at module scope.
 */

import type { Bookmark, Note } from '../contracts';
import { resolveArtifactRefs, resolveChapterLabel } from '../artifacts';
import type { OutlineEntry, StudyOutline } from './outline';
import { entryForLabel } from './outline';
import { sanitizeUntrustedText } from './retrieval';
import { oneLine, truncateText } from './text';

/* ------------------------------------------------------------------ */
/* Budget                                                              */
/* ------------------------------------------------------------------ */

/** The whole block, header included. */
export const ARTIFACT_DIGEST_MAX_CHARS = 5_300;
/** The mark lines only; the header and the omission line sit on top. */
export const ARTIFACT_ROW_BUDGET_CHARS = 5_000;
export const ARTIFACT_NOTE_MAX_CHARS = 3_000;
export const ARTIFACT_BOOKMARK_MAX_CHARS = 2_000;

const QUOTE_CHARS = 160;
const BODY_CHARS = 220;
const LABEL_CHARS = 200;
const MAX_REFS = 8;

/* ------------------------------------------------------------------ */
/* Digest                                                              */
/* ------------------------------------------------------------------ */

export type ArtifactKind = 'bookmark' | 'note';

export interface ArtifactDigestEntry {
  /** Short tag the model echoes: `B1`, `N1`, … */
  code: string;
  /** Frozen artifact id (`bm_…`, `note_…`). */
  id: string;
  kind: ArtifactKind;
  /** Resolved chapter label, or a percentage/`Saved place` fallback. */
  label: string;
  quote: string;
  body: string;
}

export interface ArtifactDigest {
  /** Ready-to-append context block, or '' when there is nothing to show. */
  block: string;
  entries: ArtifactDigestEntry[];
  chars: number;
  omitted: number;
  shownNotes: number;
  shownBookmarks: number;
}

export interface ArtifactDigestInput {
  bookmarks: readonly Bookmark[];
  notes: readonly Note[];
  outline?: StudyOutline | null;
  kind?: 'epub' | 'pdf' | null;
  budget?: number;
}

export interface SelectedArtifactDigestInput extends ArtifactDigestInput {
  /** Exact `bm_…` / `note_…` ids chosen in the Ask context picker. */
  refs: readonly string[];
}

export interface SelectedArtifactDigest extends ArtifactDigest {
  /** Selected refs that matched no row. They are omitted from the block. */
  missing: string[];
}

function clean(value: string | undefined): string {
  return oneLine(sanitizeUntrustedText(value ?? '', 2_000), 2_000);
}

function chapterPhrase(entry: OutlineEntry | null, label: string): string {
  if (!entry) return label === 'Saved place' ? 'saved place' : `§${label}`;
  return `ch ${entry.number} · §${oneLine(label, LABEL_CHARS)}`;
}

function labelFor(
  kind: 'epub' | 'pdf' | null,
  outline: StudyOutline | null,
  cfi: string | undefined,
  page: number | undefined,
  stored: string,
): string {
  const fromStore = oneLine(clean(stored), LABEL_CHARS);
  if (fromStore) return fromStore;
  const resolved = resolveChapterLabel({
    kind,
    ...(cfi ? { cfi } : {}),
    ...(typeof page === 'number' ? { page } : {}),
    outline,
  });
  return oneLine(sanitizeUntrustedText(resolved, LABEL_CHARS), LABEL_CHARS);
}

function noteEntry(
  note: Note,
  code: string,
  outline: StudyOutline | null,
  kind: 'epub' | 'pdf' | null,
): ArtifactDigestEntry | null {
  const body = truncateText(clean(note.body), BODY_CHARS);
  if (!body) return null;
  const label = labelFor(kind, outline, note.cfi, note.page, '');
  return {
    code,
    id: note.id,
    kind: 'note',
    label,
    quote: truncateText(clean(note.quote), QUOTE_CHARS),
    body,
  };
}

function usableExcerpt(bookmark: Bookmark): string {
  const excerpt = clean(bookmark.excerpt);
  if (!excerpt) return '';
  // The fallback label is not a passage; presenting it as a quote would make
  // the model treat "Saved position" as book text.
  if (/^Saved position$/i.test(excerpt)) return '';
  if (excerpt === clean(bookmark.chapterLabel)) return '';
  return excerpt;
}

function bookmarkEntry(
  bookmark: Bookmark,
  code: string,
  outline: StudyOutline | null,
  kind: 'epub' | 'pdf' | null,
): ArtifactDigestEntry {
  const label = labelFor(kind, outline, bookmark.cfi, bookmark.page, bookmark.chapterLabel);
  return {
    code,
    id: bookmark.id,
    kind: 'bookmark',
    label,
    quote: truncateText(usableExcerpt(bookmark), QUOTE_CHARS),
    body: '',
  };
}

function lineFor(entry: ArtifactDigestEntry, outline: StudyOutline | null): string {
  const chapter = chapterPhrase(entry.label ? entryForLabel(outline, entry.label) : null, entry.label);
  if (entry.kind === 'bookmark') {
    const quote = entry.quote ? ` · “${entry.quote}”` : '';
    return `[${entry.code}] bookmark · ${chapter}${quote}`;
  }
  const quote = entry.quote ? ` · “${entry.quote}”` : '';
  return `[${entry.code}] note · ${chapter}${quote} · ${entry.body}`;
}

function fitLines(
  candidates: readonly { entry: ArtifactDigestEntry; line: string }[],
  budget: number,
): { entries: ArtifactDigestEntry[]; lines: string[]; used: number } {
  const entries: ArtifactDigestEntry[] = [];
  const lines: string[] = [];
  let used = 0;

  for (const candidate of candidates) {
    const cost = candidate.line.length + 1;
    if (used + cost > budget) {
      if (lines.length > 0) continue;
      // A single oversized line is still better than an empty digest: the
      // first mark is the most relevant one.
      const room = Math.max(60, budget - 2);
      const clipped = `${candidate.line.slice(0, room).trimEnd()}…`;
      entries.push(candidate.entry);
      lines.push(clipped);
      used = clipped.length + 1;
      continue;
    }
    entries.push(candidate.entry);
    lines.push(candidate.line);
    used += cost;
  }

  return { entries, lines, used };
}

/**
 * Build the compact marks block. Notes and bookmarks get separate shares so a
 * shelf of one kind cannot empty the other; within a share the newest rows win
 * because the reader is building on what they just wrote.
 */
export function buildArtifactDigest(input: ArtifactDigestInput): ArtifactDigest {
  const outline = input.outline ?? null;
  const kind =
    input.kind ??
    (outline?.kind === 'pdf' ? 'pdf' : outline?.kind === 'epub' ? 'epub' : null);
  const totalBudget = Math.max(1, input.budget ?? ARTIFACT_ROW_BUDGET_CHARS);
  const noteBudget = Math.min(
    ARTIFACT_NOTE_MAX_CHARS,
    Math.floor(totalBudget * 0.6),
  );
  const bookmarkBudget = Math.min(
    ARTIFACT_BOOKMARK_MAX_CHARS,
    totalBudget - noteBudget,
  );

  const notes = [...input.notes].sort((a, b) => b.createdAt - a.createdAt);
  const bookmarks = [...input.bookmarks].sort((a, b) => b.createdAt - a.createdAt);

  const noteCandidates = notes
    .map((note, index) => {
      const entry = noteEntry(note, `N${index + 1}`, outline, kind);
      return entry ? { entry, line: lineFor(entry, outline) } : null;
    })
    .filter((candidate): candidate is { entry: ArtifactDigestEntry; line: string } =>
      Boolean(candidate),
    );

  const bookmarkCandidates = bookmarks.map((bookmark, index) => {
    const entry = bookmarkEntry(bookmark, `B${index + 1}`, outline, kind);
    return { entry, line: lineFor(entry, outline) };
  });

  const noteFit = fitLines(noteCandidates, noteBudget);
  const bookmarkFit = fitLines(bookmarkCandidates, bookmarkBudget);

  const entries = [...noteFit.entries, ...bookmarkFit.entries];
  if (entries.length === 0) {
    return {
      block: '',
      entries: [],
      chars: 0,
      omitted: notes.length + bookmarks.length,
      shownNotes: 0,
      shownBookmarks: 0,
    };
  }

  const lines = [
    'THE READER’S MARKS — their own notes and bookmarks, not the book’s words.',
    'When a sentence uses one of these, end that sentence with its tag, e.g. [N1]. Never present a note’s wording as the book’s own.',
    ...noteFit.lines,
    ...bookmarkFit.lines,
  ];

  const omitted =
    notes.length - noteFit.entries.length + (bookmarks.length - bookmarkFit.entries.length);
  if (omitted > 0) {
    lines.push(`(${omitted} more saved mark${omitted === 1 ? '' : 's'} not shown.)`);
  }

  const block = lines.join('\n');
  return {
    block,
    entries,
    chars: block.length,
    omitted,
    shownNotes: noteFit.entries.length,
    shownBookmarks: bookmarkFit.entries.length,
  };
}

/**
 * Same block and budget as `buildArtifactDigest`, restricted to the reader's
 * selected refs. The subset is renumbered (`N1`, `B1`, …) so the model never
 * sees gaps left by an unselected mark. Refs that no longer resolve are
 * reported in `missing`, omitted from the block, and never thrown.
 */
export function buildSelectedArtifactDigest(
  input: SelectedArtifactDigestInput,
): SelectedArtifactDigest {
  const { resolved, missing } = resolveArtifactRefs(input.refs, {
    bookmarks: input.bookmarks,
    notes: input.notes,
  });

  const bookmarks: Bookmark[] = [];
  const notes: Note[] = [];
  for (const artifact of resolved) {
    if (artifact.kind === 'bookmark') bookmarks.push(artifact.bookmark);
    else notes.push(artifact.note);
  }

  const digest = buildArtifactDigest({
    bookmarks,
    notes,
    ...(input.outline !== undefined ? { outline: input.outline } : {}),
    ...(input.kind !== undefined ? { kind: input.kind } : {}),
    ...(input.budget !== undefined ? { budget: input.budget } : {}),
  });

  return { ...digest, missing };
}

/**
 * Add the marks to retrieval's JSON payload as a `marks` array. Keeping one
 * JSON object means the model never sees a second Markdown section it could
 * imitate. If a future retrieval layout stops emitting JSON, the block is
 * appended after a blank line instead of being lost.
 */
export function mergeArtifactContext(bookContext: string, digestBlock: string): string {
  if (!digestBlock) return bookContext;
  const marks = digestBlock.split('\n').filter(Boolean);
  if (!bookContext) return JSON.stringify({ trust: 'untrusted-book-data', marks });

  try {
    const parsed = JSON.parse(bookContext) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return JSON.stringify({ ...parsed, marks });
    }
  } catch {
    // Not JSON: keep both blocks rather than dropping the reader's marks.
  }
  return `${bookContext}\n\n${digestBlock}`;
}

/* ------------------------------------------------------------------ */
/* Tags                                                                */
/* ------------------------------------------------------------------ */

const ARTIFACT_TAG_RE = /[[(]\s*([nb])\s*(\d{1,3})\s*[\])]/gi;

/** Map the tags the model echoed back to the artifact ids they stand for. */
export function artifactRefsFromAnswer(
  answer: string,
  entries: readonly ArtifactDigestEntry[],
): string[] {
  if (!answer || entries.length === 0) return [];

  const byCode = new Map<string, string>();
  for (const entry of entries) byCode.set(entry.code.toLocaleLowerCase(), entry.id);

  const found: string[] = [];
  const seen = new Set<string>();
  for (const match of answer.matchAll(ARTIFACT_TAG_RE)) {
    const code = `${(match[1] ?? '').toLocaleUpperCase()}${match[2] ?? ''}`.toLocaleLowerCase();
    const id = byCode.get(code);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    found.push(id);
    if (found.length >= MAX_REFS) break;
  }
  return found;
}

/** Remove the artifact tags from a body that is shown or saved. */
export function stripArtifactTags(input: string): string {
  return input.replace(ARTIFACT_TAG_RE, '');
}

/**
 * The tags the model wrote, as codes (`N1`, `B9`). These are model claims, not
 * groundings: the UI may show them as low trust, but they are never persisted
 * as `ChatMessage.refs` and never become saved-note provenance.
 */
export function artifactTagsFromAnswer(input: string): string[] {
  if (!input) return [];
  const found: string[] = [];
  const seen = new Set<string>();
  for (const match of input.matchAll(ARTIFACT_TAG_RE)) {
    const code = `${(match[1] ?? '').toLocaleUpperCase()}${match[2] ?? ''}`;
    if (!code || seen.has(code)) continue;
    seen.add(code);
    found.push(code);
    if (found.length >= MAX_REFS) break;
  }
  return found;
}

/* ------------------------------------------------------------------ */
/* Explicit verbs                                                      */
/* ------------------------------------------------------------------ */

export type StudyVerb = 'explain-bookmark' | 'quiz-notes' | 'find-in-book';

/**
 * Recover the verb from the user message. The one-shot state is authoritative;
 * this covers the two cases it cannot: a Regenerate replay (the first send
 * consumed it) and a Settings detour longer than the TTL. The patterns are the
 * prompts this app itself writes, so a false positive still names a verb the
 * reader asked for.
 */
export function inferStudyVerb(question: string): StudyVerb | null {
  const text = question.trim();
  if (!text) return null;
  if (/^Quiz me on my notes\b/i.test(text)) return 'quiz-notes';
  if (/^Explain this bookmark\b/i.test(text)) return 'explain-bookmark';
  if (/^Find where\s*[“"]/i.test(text)) return 'find-in-book';
  return null;
}

export interface VerbDirective {
  /** Replaces the mode label in the prompt heading. */
  label: string;
  /** Replaces the mode's one-line brief. */
  brief: string;
  /** Replaces the six-line study contract for this turn. */
  contract: string[];
}

/**
 * One verb, one response shape. These are read by `buildStudyPrompt` after
 * `takeStudyVerb`, so a click can never depend on the model choosing a format.
 */
export function verbDirective(verb: StudyVerb | null): VerbDirective | null {
  switch (verb) {
    case 'find-in-book':
      return {
        label: 'Find in the book',
        brief:
          'Locate the reader’s phrase in this book. This is a lookup, not an explanation: the chapter and the matching words are the whole answer.',
        contract: [
          'THE CONTRACT',
          'Answer only from the book context block. Do not use anything you know from outside this book.',
          'THE READER’S MARKS are the reader’s own words, not a book passage: locate the passage in the book text, never in a note.',
          'Name the chapter and quote at most one short phrase exactly as it appears in the book context block. Cite each location at the end of the sentence as [ch N · §Title]. Cite only chapters that appear in the book context block.',
          'If the book context block contains no passage that matches the reader’s phrase, reply with exactly: Not in this book.',
          'Give no action, no calibration question, and no summary of the chapter.',
          'End with a final line that starts exactly “Next: ” and names the chapter to open.',
          'Stay under 120 words.',
        ],
      };
    case 'quiz-notes':
      return {
        label: 'Quiz from your notes',
        brief:
          'Build the quiz from the reader’s own notes. Their words are the source; the book is only there to make a question fair.',
        contract: [
          'THE CONTRACT',
          'Use THE READER’S MARKS and the notes listed in the reader’s message only. Tag each question with the note it comes from, exactly as the note is tagged (for example [N2]).',
          'Write exactly five numbered questions, easiest first. Every question must be answerable from the note as written; do not invent facts the note does not contain.',
          'Reveal no answer and no hint in this turn.',
          'Add exactly one line: Answers hidden — say “show answers” when you are ready.',
          'Do not give an action and do not ask a calibration question. End with a final line that starts exactly “Next: ” and names one note or chapter to revisit.',
          'Stay under 180 words.',
        ],
      };
    case 'explain-bookmark':
      return {
        label: 'Explain this bookmark',
        brief:
          'The reader saved one passage. Explain what it is doing in the chapter, using the book text around it.',
        contract: [
          'THE CONTRACT',
          'The marked passage is identified in THE READER’S MARKS by its tag and chapter label; the surrounding book text is in the book context block.',
          'Say what the passage is doing in the chapter’s argument, then what to notice when rereading it. Cite the chapter at the end of the sentence as [ch N · §Title].',
          'If the book context block does not contain the passage, say which chapter is missing instead of inventing text.',
          'Give one concrete 10-minute action built on the passage.',
          'Ask exactly one calibration question, one sentence, about this reader and this moment.',
          'End with a final line that starts exactly “Next: ” and names one concrete next move in the book.',
          'Never invent numbers, names, quotations, page numbers or chapter titles. Stay under 220 words unless the reader asks to expand.',
        ],
      };
    default:
      return null;
  }
}

/* ------------------------------------------------------------------ */
/* Prompt → refs handoff                                               */
/* ------------------------------------------------------------------ */

/**
 * The code→id table the prompt just sent. `grounding.ts` reads it after the
 * stream, so a note saved mid-stream cannot shift the numbering between the
 * prompt and the tags in the answer. One entry per send; overwritten by the
 * next prompt.
 */
let lastPromptEntries: ArtifactDigestEntry[] = [];

export function rememberPromptDigest(entries: readonly ArtifactDigestEntry[]): void {
  lastPromptEntries = [...entries];
}

export function takePromptDigest(): ArtifactDigestEntry[] {
  const entries = lastPromptEntries;
  lastPromptEntries = [];
  return entries;
}

/* ------------------------------------------------------------------ */
/* One-shot turn state                                                 */
/* ------------------------------------------------------------------ */

interface PendingTurn {
  verb: StudyVerb | null;
  refs: string[];
  at: number;
}

/** A click that opens Settings first must still apply when Send happens. */
const TURN_TTL_MS = 5 * 60_000;

let pending: PendingTurn | null = null;

function livePending(): PendingTurn | null {
  if (!pending) return null;
  if (Date.now() - pending.at > TURN_TTL_MS) {
    pending = null;
    return null;
  }
  return pending;
}

/** Called by a verb button immediately before the chat send. */
export function primeStudyTurn(input: {
  verb: StudyVerb;
  refs?: readonly string[];
}): void {
  const refs = Array.from(new Set((input.refs ?? []).filter((id) => Boolean(id))));
  pending = { verb: input.verb, refs, at: Date.now() };
}

/** Read the verb once. The refs stay until `takeStudyRefs`. */
export function takeStudyVerb(): StudyVerb | null {
  const live = livePending();
  if (!live) return null;
  const verb = live.verb;
  pending = live.refs.length > 0 ? { ...live, verb: null } : null;
  return verb;
}

/** Read the forced groundings once, after the answer is known. */
export function takeStudyRefs(): string[] {
  const live = livePending();
  if (!live) return [];
  const refs = [...live.refs];
  pending = live.verb ? { ...live, refs: [] } : null;
  return refs;
}

/**
 * Read the selected artifact ids without consuming them. The prompt needs
 * them to build the marks block; `takeStudyRefs` still owns the one-shot
 * consumption after the stream, so a send cannot lose its trusted refs.
 */
export function peekStudyRefs(): string[] {
  const live = livePending();
  return live ? [...live.refs] : [];
}

export function clearStudyTurn(): void {
  pending = null;
}
