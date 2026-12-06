/**
 * Robust model-output parsing for the agent.
 *
 * Models are asked for a JSON envelope, but they wrap it in code fences, add a
 * friendly sentence before it, or ignore the request and answer in prose. None
 * of those is an error the reader should see: this module extracts the first
 * complete JSON object, validates what it can, and otherwise degrades to a
 * plain-text answer with an empty citation list.
 *
 * It never throws. A malformed reply is a reply, just a weaker one.
 *
 * No browser API at module scope.
 */

import { normalizeBookmarkIds } from '../artifacts/links';
import { resolveCitation } from '../study/citations';
import { entryForLabel, type OutlineEntry, type StudyOutline } from '../study/outline';
import { newId } from '../storage/id';
import { truncateText } from '../study/text';
import type { AgentCitation, AgentProposedNote, SkillReply } from './types';

/** A runaway reply should not cost a quadratic scan. */
const MAX_JSON_SCAN = 60_000;
/** Bounded recovery: retry the scan from at most this many `{` openings. */
const MAX_JSON_CANDIDATES = 32;
export const SUMMARY_MAX_CHARS = 400;
export const MAX_CITATIONS = 12;
export const MAX_PROPOSED_NOTES = 5;
const MAX_NOTE_BODY_CHARS = 4_000;

/**
 * The one envelope every skill is told to return. Kept beside the parser so
 * the instruction and the validation cannot drift apart.
 */
export const SKILL_REPLY_RULES = [
  'RETURN FORMAT',
  'Return exactly one JSON object and no text before or after it:',
  '{"summary":"...","answer":"...","citations":[{"chapter":3,"label":"The Loop","quote":"..."}],"proposedNotes":[{"body":"...","bookmarkIds":["bm_..."]}]}',
  'summary: one sentence (at most 240 characters) describing what this step established. Later steps read only this field.',
  'answer: the reader-facing answer, in Markdown. This is what the reader sees.',
  'citations: every book claim, using the chapter number and label exactly as they appear in CONTEXT. Use an empty array when nothing is cited.',
  'proposedNotes: zero or more notes the reader may save later. Never say they were saved. Use an empty array when there is no useful note.',
  'Use empty arrays for citations and proposedNotes when there is none. Do not add other keys.',
].join('\n');

interface JsonHit {
  value: unknown;
  /** The exact JSON text that parsed, for debugging and tests. */
  json: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function collapse(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/** Strings, arrays of strings, or `{text}`-shaped content parts. */
function textValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value
      .map((entry) => textValue(entry))
      .filter(Boolean)
      .join('\n');
  }
  if (isRecord(value)) {
    for (const key of ['text', 'content', 'body', 'value']) {
      const text = textValue(value[key]);
      if (text) return text;
    }
  }
  return '';
}

function firstString(record: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const text = textValue(record[key]).trim();
    if (text) return text;
  }
  return '';
}

function numberValue(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(1, Math.floor(value));
  }
  if (typeof value === 'string' && /^\d+(\.\d+)?$/.test(value.trim())) {
    const parsed = Number.parseFloat(value);
    if (Number.isFinite(parsed)) return Math.max(1, Math.floor(parsed));
  }
  return undefined;
}

/** First sentence-ish fragment; the fallback for a missing `summary`. */
export function summarizeForStep(text: string, maxChars = SUMMARY_MAX_CHARS): string {
  const clean = collapse(
    text
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/^\s{0,3}#{1,6}\s+/gm, '')
      .replace(/^\s*[-*+]\s+/gm, '')
      .replace(/\|/g, ' '),
  );
  if (!clean) return '';
  const match = /^(.{1,600}?[.!?])(?:\s|$)/.exec(clean);
  return truncateText(match?.[1] ?? clean, maxChars);
}

function stripOuterFence(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```[^\n]*\n([\s\S]*?)\n```\s*$/.exec(trimmed);
  return fenced?.[1]?.trim() ?? trimmed;
}

/**
 * One left-to-right scan from a known `{`. Balanced candidates that are prose
 * (e.g. `{curly braces}`) are discarded and the scan continues after their
 * closing brace; a candidate only counts when `JSON.parse` agrees with it.
 */
function scanForObject(text: string, limit: number, from: number): JsonHit | null {
  let start = -1;
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = from; index < limit; index += 1) {
    const char = text[index];

    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }

    if (char === '{') {
      if (depth === 0) start = index;
      depth += 1;
      continue;
    }

    if (char !== '}' || depth === 0) continue;

    depth -= 1;
    if (depth !== 0 || start === -1) continue;

    const candidate = text.slice(start, index + 1);
    start = -1;
    try {
      const value: unknown = JSON.parse(candidate);
      if (isRecord(value)) return { value, json: candidate };
    } catch {
      // Not JSON; keep scanning after this brace. The next `{` may open the
      // real object.
    }
  }

  return null;
}

/**
 * Find the first balanced JSON object anywhere in the reply, with bounded
 * recovery from prose braces.
 *
 * A single scan from the first `{` loses an envelope when the prose before it
 * has an unmatched `{`: the depth never returns to zero. Retrying from the
 * next `{` recovers it. The retry count is capped, so the worst case is
 * O(n × MAX_JSON_CANDIDATES), not the O(n²) of rescanning every brace.
 */
export function extractJsonObject(raw: string): JsonHit | null {
  const text = typeof raw === 'string' ? raw : '';
  if (!text) return null;

  const limit = Math.min(text.length, MAX_JSON_SCAN);
  let from = 0;

  for (let candidate = 0; candidate < MAX_JSON_CANDIDATES; candidate += 1) {
    const start = text.indexOf('{', from);
    if (start === -1 || start >= limit) return null;

    const hit = scanForObject(text, limit, start);
    if (hit) return hit;

    from = start + 1;
  }

  return null;
}

function readCitation(value: unknown): AgentCitation | null {
  if (typeof value === 'string') {
    const label = collapse(value);
    return label ? { label: truncateText(label, 120) } : null;
  }
  if (!isRecord(value)) return null;

  const chapter = numberValue(value.chapter ?? value.chapterNumber ?? value.chapter_number ?? value.number);
  const label = collapse(
    textValue(value.label ?? value.title ?? value.chapterLabel ?? value.chapter_label ?? value.section),
  );
  const quote = collapse(textValue(value.quote ?? value.excerpt ?? value.text));
  if (!label && chapter === undefined && !quote) return null;

  return {
    ...(chapter !== undefined ? { chapter } : {}),
    label: truncateText(
      label || (chapter !== undefined ? `Chapter ${chapter}` : 'The book'),
      120,
    ),
    ...(quote ? { quote: truncateText(quote, 200) } : {}),
  };
}

function readCitations(value: unknown, fallback: unknown): AgentCitation[] {
  const source = Array.isArray(value) ? value : Array.isArray(fallback) ? fallback : [];
  const citations: AgentCitation[] = [];
  const seen = new Set<string>();

  for (const entry of source) {
    const citation = readCitation(entry);
    if (!citation) continue;
    const key = `${citation.chapter ?? ''}|${citation.label}|${citation.quote ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    citations.push(citation);
    if (citations.length >= MAX_CITATIONS) break;
  }

  return citations;
}

/**
 * Re-anchor model citations to the book's outline before they are persisted or
 * displayed.
 *
 * The model's chapter number and label are a lookup key, never an identity:
 * a numbered citation survives only when `resolveCitation` finds that exact
 * number and the label agrees. A spoofed `9999 · A Theory of Attention` is
 * therefore dropped even when the title belongs to a real chapter. A citation
 * without a number may be resolved by its label; if that fails it is dropped.
 *
 * With no outline, nothing can be verified, so chapter numbers are removed and
 * only the labels remain (the UI marks them unresolved and never jumps).
 */
export function resolveAgentCitations(
  citations: readonly AgentCitation[],
  outline: StudyOutline | null,
): AgentCitation[] {
  const resolved: AgentCitation[] = [];
  const seen = new Set<string>();

  for (const citation of citations) {
    const quote = citation.quote?.trim();
    let entry: OutlineEntry | null = null;

    if (outline) {
      if (citation.chapter !== undefined) {
        entry = resolveCitation(outline, {
          chapter: citation.chapter,
          title: citation.label,
          raw: '',
        });
      } else if (citation.label) {
        entry = entryForLabel(outline, citation.label);
      }
      // A known outline that cannot match the claim means the citation is
      // unverifiable: drop it instead of showing the model's invented label.
      if (!entry) continue;
    }

    const key = entry
      ? `${entry.number}|${entry.label}`
      : `unknown|${citation.label}`;
    if (seen.has(key)) continue;
    if (!entry && !citation.label) continue;
    seen.add(key);

    resolved.push({
      ...(entry ? { chapter: entry.number, label: entry.label } : { label: citation.label }),
      ...(quote ? { quote } : {}),
    });
  }

  return resolved;
}

function readProposedNote(value: unknown): AgentProposedNote | null {
  if (typeof value === 'string') {
    const body = collapse(value);
    return body ? { id: newId('pn'), body: truncateText(body, MAX_NOTE_BODY_CHARS) } : null;
  }
  if (!isRecord(value)) return null;

  const body = textValue(value.body ?? value.text ?? value.content ?? value.note).trim();
  if (!body) return null;

  const bookmarkIds = normalizeBookmarkIds(
    value.bookmarkIds ?? value.bookmark_ids ?? value.refs ?? value.bookmarkRefs,
  );

  return {
    id: newId('pn'),
    body: truncateText(body, MAX_NOTE_BODY_CHARS),
    ...(bookmarkIds.length > 0 ? { bookmarkIds } : {}),
  };
}

function readProposedNotes(value: unknown, fallback: unknown): AgentProposedNote[] {
  const source = Array.isArray(value) ? value : Array.isArray(fallback) ? fallback : [];
  const notes: AgentProposedNote[] = [];
  const seen = new Set<string>();

  for (const entry of source) {
    const note = readProposedNote(entry);
    if (!note) continue;
    const key = note.body;
    if (seen.has(key)) continue;
    seen.add(key);
    notes.push(note);
    if (notes.length >= MAX_PROPOSED_NOTES) break;
  }

  return notes;
}

/**
 * Typed validator for an already-parsed value. Returns null when the object
 * carries no usable text at all; partial objects are repaired, not rejected.
 */
export function readSkillReply(value: unknown): SkillReply | null {
  if (!isRecord(value)) return null;

  const answer = firstString(value, ['answer', 'text', 'response', 'content', 'result', 'output', 'message']);
  const rawSummary = firstString(value, ['summary', 'takeaway', 'brief']);

  if (!answer && !rawSummary) return null;

  const answerText = answer || rawSummary;
  const summary = truncateText(
    collapse(rawSummary || summarizeForStep(answerText)),
    SUMMARY_MAX_CHARS,
  );

  return {
    summary,
    answer: answerText.trim(),
    citations: readCitations(value.citations ?? value.sources, value.references),
    proposedNotes: readProposedNotes(
      value.proposedNotes ?? value.proposed_notes ?? value.notes,
      value.proposed,
    ),
    plainText: false,
  };
}

function plainTextReply(text: string): SkillReply {
  const cleaned = stripOuterFence(text);
  return {
    summary: summarizeForStep(cleaned),
    answer: cleaned,
    citations: [],
    proposedNotes: [],
    plainText: true,
  };
}

/**
 * Parse a streamed reply into the envelope. A valid JSON object wins; anything
 * else becomes the answer verbatim, with no citations and no proposed notes.
 */
export function parseSkillReply(raw: string): SkillReply {
  const text = typeof raw === 'string' ? raw : '';
  if (!text.trim()) {
    return { summary: '', answer: '', citations: [], proposedNotes: [], plainText: true };
  }

  const hit = extractJsonObject(text);
  if (hit) {
    const parsed = readSkillReply(hit.value);
    if (parsed) return parsed;
  }

  return plainTextReply(text);
}
