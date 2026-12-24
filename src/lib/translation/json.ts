/**
 * Validation and repair for the style pass's JSON envelope.
 *
 * The style call asks for one strict object:
 *
 *   {
 *     "tone": "…",
 *     "register": "…",
 *     "sentenceLength": "…",
 *     "regionalVariant": "…",
 *     "catchphrases": ["…"],
 *     "glossary": [{ "source": "…", "target": "…", "note": "…" }]
 *   }
 *
 * A model may still wrap it in a fence, add a sentence, use snake_case keys,
 * emit trailing commas or return the glossary as a source→target map. None of
 * that is worth failing the job over: this module extracts the first balanced
 * object, repairs the common JSON mistakes, rebuilds a fresh object from known
 * keys only (unknown fields are dropped) and caps every field.
 *
 * Rules enforced here, shared with `types.ts` and the prompt:
 *  - at most 20 catchphrases and 80 glossary terms;
 *  - every string is plain text, at most 200 characters, with HTML removed;
 *  - a glossary entry needs both a source and a target;
 *  - source terms are unique per job after lowercasing.
 *
 * It never throws. A reply with no usable field becomes a degraded result, and
 * the caller continues with an empty bible.
 *
 * No browser API at module scope.
 */

import {
  MAX_TRANSLATION_CATCHPHRASES,
  MAX_TRANSLATION_GLOSSARY,
  MAX_TRANSLATION_TERM_CHARS,
  type TranslationGlossaryEntry,
  type TranslationStyleBible,
} from './types';

/** A runaway reply should not cost a quadratic scan. */
const MAX_JSON_SCAN = 80_000;
/** Bounded recovery: retry the scan from at most this many `{` openings. */
const MAX_JSON_CANDIDATES = 32;

export interface JsonObjectHit {
  value: Record<string, unknown>;
  /** The exact JSON text that parsed, for debugging and tests. */
  json: string;
}

export interface StyleEnvelope {
  styleBible: TranslationStyleBible | null;
  glossary: TranslationGlossaryEntry[];
}

export interface ParsedStyleReply extends StyleEnvelope {
  /** True when the reply carried no usable field at all. */
  degraded: boolean;
  /** True when extraction or JSON repair changed the raw reply. */
  repaired: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Hard-cut by code point; never split a surrogate pair. */
function capCodePoints(value: string, limit: number): string {
  if (value.length <= limit) return value;
  return Array.from(value).slice(0, limit).join('');
}

/**
 * HTML is not valid in these short fields. Strip paired script/style blocks,
 * then any tag-shaped token; `2 < 3` and `x > y` are left alone because the
 * tag regex requires a letter, `/` or `!` after `<`.
 */
const BLOCK_TAGS = /<\s*(script|style)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi;
const ANY_TAG = /<\/?[a-z!][^<>]{0,512}>/gi;
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

function decodeEntities(value: string): string {
  return value.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]{1,7});/gi,
    (match, body: string) => {
      const key = body.toLowerCase();
      if (key === 'amp') return '&';
      if (key === 'lt') return '<';
      if (key === 'gt') return '>';
      if (key === 'quot') return '"';
      if (key === 'apos') return "'";
      if (key === 'nbsp') return ' ';
      if (key.startsWith('#x')) {
        const code = Number.parseInt(key.slice(2), 16);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      }
      if (key.startsWith('#')) {
        const code = Number.parseInt(key.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      }
      return match;
    },
  );
}

/**
 * The one text cleaner for every style field. Collapses whitespace (these are
 * one-line descriptors, not prose), removes HTML, decodes the common entities
 * and caps by code point. The raw input is bounded before the regexes run, so
 * a pathological 10 MiB string cannot make the scan expensive.
 */
export function sanitizePlainText(
  value: unknown,
  limit: number = MAX_TRANSLATION_TERM_CHARS,
): string {
  if (typeof value !== 'string' || value.length === 0) return '';

  const max =
    typeof limit === 'number' && Number.isFinite(limit) && limit > 0
      ? Math.floor(limit)
      : MAX_TRANSLATION_TERM_CHARS;
  const bounded = capCodePoints(value, Math.max(400, max * 8));
  // Decode first: `&lt;b&gt;` must not survive as a tag after the strip pass.
  const stripped = decodeEntities(bounded)
    .replace(BLOCK_TAGS, ' ')
    .replace(ANY_TAG, ' ')
    .replace(CONTROL_CHARS, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return capCodePoints(stripped, max);
}

function readString(value: unknown, limit: number = MAX_TRANSLATION_TERM_CHARS): string {
  if (typeof value === 'string') return sanitizePlainText(value, limit);
  if (typeof value === 'number' && Number.isFinite(value)) {
    return sanitizePlainText(String(value), limit);
  }
  return '';
}

function firstString(
  record: Record<string, unknown>,
  keys: readonly string[],
): string {
  for (const key of keys) {
    const text = readString(record[key]);
    if (text) return text;
  }
  return '';
}

/* ------------------------------------------------------------------ */
/* JSON extraction and repair                                          */
/* ------------------------------------------------------------------ */

/**
 * Return the first balanced `{…}` from `from`, regardless of whether it
 * parses. Used by the repair path after the strict scanner has failed.
 */
function scanBalanced(text: string, limit: number, from: number): string | null {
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
    if (depth === 0 && start !== -1) return text.slice(start, index + 1);
  }

  return null;
}

/**
 * Find the first balanced JSON object anywhere in the reply. Prose braces are
 * skipped with bounded retries, so an unmatched `{` before the envelope does
 * not lose it. Only an object `JSON.parse` agrees with is returned.
 */
export function extractJsonObject(raw: string): JsonObjectHit | null {
  const text = typeof raw === 'string' ? raw : '';
  if (!text) return null;

  const limit = Math.min(text.length, MAX_JSON_SCAN);
  let from = 0;

  for (let candidate = 0; candidate < MAX_JSON_CANDIDATES; candidate += 1) {
    const start = text.indexOf('{', from);
    if (start === -1 || start >= limit) return null;

    const json = scanBalanced(text, limit, start);
    if (json) {
      try {
        const value: unknown = JSON.parse(json);
        if (isRecord(value)) return { value, json };
      } catch {
        // Not valid JSON; keep scanning after this opening brace.
      }
    }

    from = start + 1;
  }

  return null;
}

function stripOuterFence(value: string): string {
  const trimmed = value.trim();
  const fenced = /^```[^\n]*\n([\s\S]*?)\n```\s*$/.exec(trimmed);
  return fenced?.[1]?.trim() ?? trimmed;
}

/**
 * Repair the JSON mistakes models actually make, without touching string
 * contents: trailing commas before `}`/`]`, `//` and `/*…*\/` comments, and a
 * BOM. Full-width quotes are deliberately not rewritten — they may be real
 * text.
 */
export function repairJsonText(raw: string): string {
  const text = (typeof raw === 'string' ? raw : '').replace(/^\uFEFF/, '').trim();
  if (!text) return '';

  let out = '';
  let inString = false;
  let escaped = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];

    if (inString) {
      out += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }

    if (char === '"') {
      inString = true;
      out += char;
      continue;
    }

    if (char === '/' && text[index + 1] === '/') {
      while (index < text.length && text[index] !== '\n') index += 1;
      out += '\n';
      continue;
    }

    if (char === '/' && text[index + 1] === '*') {
      index += 2;
      while (
        index < text.length &&
        !(text[index] === '*' && text[index + 1] === '/')
      ) {
        index += 1;
      }
      index += 1;
      out += ' ';
      continue;
    }

    if (char === ',') {
      let look = index + 1;
      while (look < text.length && /\s/.test(text[look] ?? '')) look += 1;
      const next = text[look];
      if (next === '}' || next === ']') continue;
    }

    out += char;
  }

  return out.trim();
}

/**
 * Walk balanced candidates and return the first one that parses after
 * `repairJsonText`. Prose braces are skipped with the same bounded retry as
 * the strict scanner, so one `{not json}` before the envelope cannot block it.
 */
function findRepairedObject(raw: string): { value: unknown; repaired: boolean } | null {
  const text = stripOuterFence(raw);
  if (!text) return null;

  const limit = Math.min(text.length, MAX_JSON_SCAN);
  let from = 0;

  for (let candidate = 0; candidate < MAX_JSON_CANDIDATES; candidate += 1) {
    const start = text.indexOf('{', from);
    if (start === -1 || start >= limit) return null;

    const json = scanBalanced(text, limit, start);
    if (json) {
      try {
        return { value: JSON.parse(repairJsonText(json)), repaired: true };
      } catch {
        // Not repairable JSON; try the next opening brace.
      }
    }

    from = start + 1;
  }

  return null;
}

/**
 * Parse the reply with two passes: the strict scanner first, then balanced
 * candidates after `repairJsonText`. Returns null when neither path yields an
 * object.
 */
function parseLoose(raw: string): { value: unknown; repaired: boolean } | null {
  const text = stripOuterFence(typeof raw === 'string' ? raw : '');
  if (!text) return null;

  const strict = extractJsonObject(text);
  if (strict) return { value: strict.value, repaired: text !== strict.json };

  const repaired = findRepairedObject(text);
  if (repaired) return repaired;

  try {
    const value: unknown = JSON.parse(repairJsonText(text));
    return { value, repaired: true };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

function readCatchphrases(value: unknown): string[] {
  const entries: unknown[] = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/\n|;|•/)
      : [];

  const phrases: string[] = [];
  const seen = new Set<string>();

  for (const entry of entries) {
    if (phrases.length >= MAX_TRANSLATION_CATCHPHRASES) break;

    const phrase = readString(
      isRecord(entry) ? (entry.phrase ?? entry.text ?? entry.value) : entry,
    );
    if (!phrase) continue;

    const key = phrase.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    phrases.push(phrase);
  }

  return phrases;
}

function glossaryFromMap(value: Record<string, unknown>): unknown[] {
  const entries: unknown[] = [];
  for (const [source, target] of Object.entries(value)) {
    if (typeof target === 'string') {
      entries.push({ source, target });
    } else if (isRecord(target)) {
      // The map key is the term; a nested `source` must not override it.
      entries.push({ ...target, source });
    }
  }
  return entries;
}

function readGlossary(value: unknown): TranslationGlossaryEntry[] {
  const entries: unknown[] = Array.isArray(value)
    ? value
    : isRecord(value)
      ? glossaryFromMap(value)
      : [];

  const glossary: TranslationGlossaryEntry[] = [];
  const seen = new Set<string>();

  for (const entry of entries) {
    if (glossary.length >= MAX_TRANSLATION_GLOSSARY) break;

    let source = '';
    let target = '';
    let note = '';

    if (Array.isArray(entry)) {
      source = readString(entry[0]);
      target = readString(entry[1]);
      note = readString(entry[2]);
    } else if (isRecord(entry)) {
      source = firstString(entry, ['source', 'term', 'original', 'from', 'word']);
      target = firstString(entry, ['target', 'translation', 'to', 'translated', 'equivalent']);
      note = firstString(entry, ['note', 'notes', 'hint', 'context', 'usage']);
    } else if (typeof entry === 'string') {
      const pair = /^(.+?)\s*(?:=>|→)\s*(.+)$/.exec(entry);
      if (pair) {
        source = readString(pair[1]);
        target = readString(pair[2]);
      }
    }

    if (!source || !target) continue;

    const key = source.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    glossary.push({ source, target, ...(note ? { note } : {}) });
  }

  return glossary;
}

/**
 * Rebuild a style bible from known keys only. Aliases cover the common model
 * slips (`sentence_length`, `catchPhrases`, `voice`, `variant`); everything
 * else is dropped. Null when the object carries no usable descriptor.
 */
export function readStyleBible(value: unknown): TranslationStyleBible | null {
  if (!isRecord(value)) return null;

  const tone = firstString(value, ['tone', 'voice', 'mood']);
  const register = firstString(value, ['register', 'style', 'diction']);
  const sentenceLength = firstString(value, [
    'sentenceLength',
    'sentence_length',
    'averageSentenceLength',
    'average_sentence_length',
    'sentences',
  ]);
  const regionalVariant = firstString(value, [
    'regionalVariant',
    'regional_variant',
    'variant',
    'locale',
    'region',
  ]);
  const catchphrases = readCatchphrases(
    value.catchphrases ?? value.catchPhrases ?? value.phrases ?? value.tics,
  );

  if (!tone && !register && !sentenceLength && !regionalVariant && catchphrases.length === 0) {
    return null;
  }

  return { tone, register, sentenceLength, regionalVariant, catchphrases };
}

/**
 * Collect the root object and its nested containers (`styleBible`, `bible`,
 * `style`, `data`, `result`, …) breadth-first, bounded. A model may wrap the
 * bible and put the glossary beside it in another branch; reading every branch
 * keeps both without guessing one exact shape.
 */
function containerChain(value: Record<string, unknown>): Record<string, unknown>[] {
  const keys = [
    'styleBible',
    'style_bible',
    'bible',
    'style',
    'data',
    'result',
    'output',
    'response',
  ] as const;

  const containers: Record<string, unknown>[] = [value];
  const queue: Record<string, unknown>[] = [value];

  while (queue.length > 0 && containers.length < 8) {
    const current = queue.shift();
    if (!current) break;

    for (const key of keys) {
      const nested = current[key];
      if (!isRecord(nested) || containers.includes(nested)) continue;

      containers.push(nested);
      queue.push(nested);
      if (containers.length >= 8) break;
    }
  }

  return containers;
}

/** Read the bible and glossary from one parsed object, with unknown keys dropped. */
export function readStyleEnvelope(value: unknown): StyleEnvelope | null {
  if (!isRecord(value)) return null;

  const containers = containerChain(value);

  let styleBible: TranslationStyleBible | null = null;
  for (let index = containers.length - 1; index >= 0; index -= 1) {
    const container = containers[index];
    if (!container) continue;
    styleBible = readStyleBible(container);
    if (styleBible) break;
  }

  let glossary: TranslationGlossaryEntry[] = [];
  for (let index = containers.length - 1; index >= 0; index -= 1) {
    const container = containers[index];
    if (!container) continue;
    glossary = readGlossary(
      container.glossary ?? container.terms ?? container.lexicon,
    );
    if (glossary.length > 0) break;
  }

  if (!styleBible && glossary.length === 0) return null;
  return { styleBible, glossary };
}

/**
 * The one entry point the style pass uses. Never throws; a reply that cannot
 * be read becomes `degraded: true` with an empty envelope.
 */
export function parseStyleJson(raw: string): ParsedStyleReply {
  const text = typeof raw === 'string' ? raw : '';
  if (!text.trim()) {
    return { styleBible: null, glossary: [], degraded: true, repaired: false };
  }

  const parsed = parseLoose(text);
  if (!parsed) {
    return { styleBible: null, glossary: [], degraded: true, repaired: false };
  }

  const envelope = readStyleEnvelope(parsed.value);
  if (!envelope) {
    return { styleBible: null, glossary: [], degraded: true, repaired: parsed.repaired };
  }

  return {
    styleBible: envelope.styleBible,
    glossary: envelope.glossary,
    degraded: false,
    repaired: parsed.repaired,
  };
}
