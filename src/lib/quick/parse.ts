/**
 * Tolerant reader for the quick-answer envelope.
 *
 * Models wrap JSON in fences, add a sentence before it, rename a key or answer
 * in prose. None of that is an error the reader should see. This module reuses
 * the agent's bounded `extractJsonObject` (32 candidate openings, 60k scan),
 * repairs what it can, caps every field, and falls back to the raw text when
 * there is no usable envelope.
 *
 * It never throws. A malformed reply is still a reply, just a weaker one.
 *
 * No browser API at module scope.
 */

import { extractJsonObject } from '../agent/json';
import { capCharacters } from '../selection/text';
import {
  QUICK_FIELD_LIMIT,
  QUICK_MAX_EXAMPLES,
  type QuickExample,
  type QuickKind,
} from './types';

export interface ParsedQuickReply {
  translation?: string;
  meaning?: string;
  examples: QuickExample[];
  registerNote?: string;
  uncertain: boolean;
  /** True when no usable envelope was found and the raw text is the answer. */
  degraded: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function collapse(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/** Strings, arrays of strings, or a `{text}`-shaped content part. */
function textValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (Array.isArray(value)) {
    return value
      .map((entry) => textValue(entry))
      .filter(Boolean)
      .join(' ');
  }
  if (isRecord(value)) {
    for (const key of ['text', 'content', 'body', 'value']) {
      const text = textValue(value[key]);
      if (text) return text;
    }
  }
  return '';
}

function firstText(record: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const text = textValue(record[key]);
    if (text.trim()) return text;
  }
  return '';
}

/** Every displayed field is one line and at most 600 characters. */
function field(value: unknown): string {
  return capCharacters(collapse(textValue(value)), QUICK_FIELD_LIMIT);
}

const TRANSLATION_KEYS = [
  'translation',
  'translated',
  'translationTarget',
  'translation_target',
  'targetTranslation',
  'traduccion',
  'traducción',
  'traduccionDestino',
] as const;

const MEANING_KEYS = [
  'meaning',
  'definition',
  'define',
  'explanation',
  'sense',
  'significado',
  'definicion',
  'definición',
  'acepcion',
  'acepción',
] as const;

const REGISTER_KEYS = [
  'registerNote',
  'register_note',
  'register',
  'usageNote',
  'usage_note',
  'usage',
  'note',
  'nota',
  'registro',
  'notaDeUso',
  'nota_de_uso',
] as const;

const SOURCE_KEYS = ['source', 'original', 'term', 'phrase', 'text', 'frase', 'origen'] as const;
const TARGET_KEYS = [
  'target',
  'translation',
  'translated',
  'traduccion',
  'traducción',
  'destino',
] as const;

const UNCERTAIN_KEYS = [
  'uncertain',
  'unsure',
  'lowConfidence',
  'low_confidence',
  'dudoso',
  'incierto',
] as const;

function readUncertain(record: Record<string, unknown>): boolean {
  for (const key of UNCERTAIN_KEYS) {
    const value = record[key];
    if (value === true) return true;
    if (typeof value === 'string' && /^(?:true|yes|sí|si)$/i.test(value.trim())) return true;
  }

  const confidence = collapse(
    textValue(record.confidence ?? record.confianza ?? record.certainty),
  ).toLowerCase();
  return confidence === 'low' || confidence === 'baja' || confidence === 'uncertain';
}

function readExamples(value: unknown): QuickExample[] {
  if (!Array.isArray(value)) return [];

  const examples: QuickExample[] = [];
  const seen = new Set<string>();

  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const source = field(firstText(entry, SOURCE_KEYS));
    const target = field(firstText(entry, TARGET_KEYS));
    if (!source || !target) continue;

    const key = `${source}\u0000${target}`;
    if (seen.has(key)) continue;
    seen.add(key);
    examples.push({ source, target });
    if (examples.length >= QUICK_MAX_EXAMPLES) break;
  }

  return examples;
}

const RAW_FENCE = /^```[^\n]*\n([\s\S]*?)\n```\s*$/;

function unfence(value: string): string {
  const trimmed = value.trim();
  const fenced = RAW_FENCE.exec(trimmed);
  return fenced?.[1]?.trim() ?? trimmed;
}

function readEnvelope(value: Record<string, unknown>): ParsedQuickReply | null {
  const translation = field(firstText(value, TRANSLATION_KEYS));
  const meaning = field(firstText(value, MEANING_KEYS));
  const registerNote = field(firstText(value, REGISTER_KEYS));
  const examples = readExamples(
    value.examples ?? value.usages ?? value.usage ?? value.ejemplos ?? value.sampleSentences,
  );

  if (!translation && !meaning && examples.length === 0 && !registerNote) return null;

  return {
    ...(translation ? { translation } : {}),
    ...(meaning ? { meaning } : {}),
    examples,
    ...(registerNote ? { registerNote } : {}),
    uncertain: readUncertain(value),
    degraded: false,
  };
}

function degradedReply(raw: string, kind: QuickKind): ParsedQuickReply {
  const text = unfence(raw);
  const answer = capCharacters(collapse(text), QUICK_FIELD_LIMIT);
  return {
    ...(answer ? (kind === 'translate' ? { translation: answer } : { meaning: answer }) : {}),
    examples: [],
    uncertain: false,
    degraded: true,
  };
}

/**
 * Parse the streamed reply. A usable object wins; anything else becomes the
 * answer verbatim (in `translation` for translate, `meaning` for define).
 */
export function parseQuickReply(raw: string, kind: QuickKind): ParsedQuickReply {
  const text = typeof raw === 'string' ? raw : '';
  if (!text.trim()) return degradedReply('', kind);

  const hit = extractJsonObject(text);
  if (hit && isRecord(hit.value)) {
    const parsed = readEnvelope(hit.value);
    if (parsed) return parsed;
  }

  return degradedReply(text, kind);
}

/**
 * The deadline path: return a result only when a complete, usable envelope is
 * already in the buffer. A half-written envelope (including a complete nested
 * example object) is not enough.
 */
export function parseCompleteQuickReply(
  raw: string,
  kind: QuickKind,
): ParsedQuickReply | null {
  if (!extractJsonObject(raw)) return null;
  const parsed = parseQuickReply(raw, kind);
  return parsed.degraded ? null : parsed;
}
