/**
 * Route a typed goal to the fast path, or say "not sure" and let the agent
 * handle it.
 *
 * The classifier is deliberately conservative. It recognises the shapes a
 * reader actually types when they want one word explained or translated:
 *
 *   what does palimpsest mean?      define   palimpsest
 *   define “palimpsest”             define   palimpsest
 *   qué significa palimpsesto       define   palimpsesto
 *   significa palimpsesto           define   palimpsesto
 *   translate “palimpsest”          translate palimpsest
 *   traduce «palimpsesto»           translate palimpsesto
 *   how do you say … in Spanish     translate (explicit target)
 *
 * Anything long, multi-question, or starting with an agent verb (`why`,
 * `explain`, `compare`, `por qué`, `explica`, …) returns null. A false
 * negative is cheap: the agent answers. A false positive steals a real task
 * from the planner, so the bar stays high.
 *
 * `hasSelection` matters for goals that point at the quote ("define this",
 * "translate it"): those are valid only when a selection exists.
 *
 * No browser API at module scope.
 */

import { capCharacters } from '../selection/text';
import {
  QUICK_GOAL_MAX_CHARS,
  QUICK_GOAL_MAX_WORDS,
  QUICK_PHRASE_MAX_CHARS,
  QUICK_PHRASE_MAX_WORDS,
  type QuickIntent,
} from './types';

const LANGUAGE_TOKEN =
  '(?:english|spanish|french|german|portuguese|italian|ingl[eé]s|espa[nñ]ol|castellano|franc[eé]s|alem[aá]n|portugu[eé]s|italiano|en|es|fr|de|pt|it)';

/** `… to Spanish`, `… en español`, `… al inglés`, at the end of the goal. */
const TARGET_SUFFIX = new RegExp(
  `\\s+(?:to|into|in|en|al|a\\s+el)\\s+(${LANGUAGE_TOKEN})\\s*[?.!]*$`,
  'iu',
);

/** `… from Spanish`, `… del inglés`, when the goal names both languages. */
const SOURCE_SUFFIX = new RegExp(
  `\\s+(?:from|desde|del|de\\s+el)\\s+(${LANGUAGE_TOKEN})\\s*[?.!]*$`,
  'iu',
);

const TARGET_TAGS: Record<string, string> = {
  english: 'en',
  inglés: 'en',
  ingles: 'en',
  en: 'en',
  spanish: 'es',
  español: 'es',
  espanol: 'es',
  castellano: 'es',
  es: 'es',
  french: 'fr',
  français: 'fr',
  francais: 'fr',
  fr: 'fr',
  german: 'de',
  alemán: 'de',
  aleman: 'de',
  de: 'de',
  portuguese: 'pt',
  português: 'pt',
  portugues: 'pt',
  pt: 'pt',
  italian: 'it',
  italiano: 'it',
  it: 'it',
};

/** A goal that opens with one of these is a task, not a dictionary lookup. */
const AGENT_START =
  /^(?:why|how|when|where|who|which|what\s+if|explain|summar|compare|analy[sz]e|describe|discuss|tell\s+me|por\s+qu[eé]|c[oó]mo|cu[aá]ndo|d[oó]nde|qui[eé]n|explica|resume|compara|analiza|describe|discute|h[aá]blame)\b/iu;

const SAY_GOAL = /^(?:how\s+(?:do|would)\s+you\s+say|c[oó]mo\s+se\s+dice)\b/iu;

const PRONOUN =
  /^(?:it|this|that|this\s+word|the\s+word|the\s+text|the\s+selection|the\s+passage|esto|eso|esta|este|esta\s+palabra|la\s+palabra|el\s+texto|la\s+selecci[oó]n|el\s+pasaje)$/iu;

const SOURCE_MENTION =
  /^(?:the|this|that|el|la|este|esta|ese|esa)\s+(?:author|book|passage|chapter|text|writer|page|autor|libro|pasaje|cap[ií]tulo|texto|escritor|p[aá]gina)\b/iu;

/** "X and why…" is a compound task, not a phrase to define. */
const CLAUSE_TAIL =
  /\b(?:and|y)\s+(?:why|how|when|where|por\s+qu[eé]|c[oó]mo|cu[aá]ndo|d[oó]nde|explain|explica|compare|compara|tell|dime|give|da|include|incluye|show|muestra)\b/iu;

/** A target phrase left inside the object means the command had extra parts. */
const RESIDUAL_TARGET = new RegExp(
  `\\b(?:to|into|in|en|al|a\\s+el)\\s+${LANGUAGE_TOKEN}\\b`,
  'iu',
);

const DEFINE_PATTERNS: readonly RegExp[] = [
  /^what\s+(?:does|do)\s+(.+?)\s+mean[?.!]*$/iu,
  /^what\s+is\s+the\s+meaning\s+of\s+(.+?)[?.!]*$/iu,
  /^(?:the\s+)?meaning\s+of\s+(.+?)[?.!]*$/iu,
  /^(?:the\s+)?definition\s+of\s+(.+?)[?.!]*$/iu,
  /^qu[eé]\s+significa\s+(.+?)[?.!]*$/iu,
  /^qu[eé]\s+quiere\s+decir\s+(.+?)[?.!]*$/iu,
  /^(?:el\s+)?significado\s+de\s+(.+?)[?.!]*$/iu,
  /^(?:la\s+)?definici[oó]n\s+de\s+(.+?)[?.!]*$/iu,
  /^significa\s+(.+?)[?.!]*$/iu,
  /^define\s+(.+?)[?.!]*$/iu,
];

const BARE_DEFINE =
  /^def[ií]ne(?:lo|la)?(?:\s+(?:this|it|the\s+word|the\s+selection|esto|esta\s+palabra|la\s+palabra|la\s+selecci[oó]n))?[?.!]*$/iu;

const BARE_TRANSLATE =
  /^(?:translate|trad[uú]celo|trad[uú]cela|trad[uú]ce|traducir)(?:\s+(?:this|it|the\s+selection|esto|esta\s+palabra|la\s+palabra|la\s+selecci[oó]n))?[?.!]*$/iu;

const EXPLICIT_SAY =
  /^(?:how\s+(?:do|would)\s+you\s+say|c[oó]mo\s+se\s+dice)\s+(.+?)[?.!]*$/iu;

const WHAT_IS =
  /^(?:what\s+is|qu[eé]\s+es)\s+(.+?)[?.!]*$/iu;

const TRANSLATE_VERB =
  /^(?:translate|traduce|traducir|trad[uú]celo|trad[uú]cela)\s+(.+?)[?.!]*$/iu;

function normalizeGoal(goal: string): string {
  return (typeof goal === 'string' ? goal : '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function targetTag(value: string): string {
  const key = value.trim().toLowerCase().replace(/\.$/u, '');
  return TARGET_TAGS[key] ?? capCharacters(key, 24);
}

function splitTarget(goal: string): { body: string; target?: string } {
  let body = goal;
  let target: string | undefined;

  const targetMatch = TARGET_SUFFIX.exec(body);
  if (targetMatch && targetMatch.index > 0) {
    const before = body.slice(0, targetMatch.index).trim();
    if (before) {
      body = before;
      target = targetTag(targetMatch[1] ?? '');
    }
  }

  // "translate X from Spanish to English": the source phrase is not part of
  // the object. It is dropped here; the prompt detects the source language.
  const sourceMatch = SOURCE_SUFFIX.exec(body);
  if (sourceMatch && sourceMatch.index > 0) {
    const before = body.slice(0, sourceMatch.index).trim();
    if (before) body = before;
  }

  return target ? { body, target } : { body };
}

function cleanPhrase(value: string): string {
  let text = capCharacters(value.trim(), QUICK_PHRASE_MAX_CHARS + 20);
  text = text.replace(/^["'“”‘’«»]+/u, '').replace(/["'“”‘’«»]+$/u, '').trim();
  text = text.replace(/[?.!,;:]+$/u, '').trim();
  return text;
}

/** `{}` means "the selection", `null` means "not a usable phrase". */
function resolvePhrase(raw: string, hasSelection: boolean): { text?: string } | null {
  const phrase = cleanPhrase(raw);
  if (!phrase) return null;

  if (PRONOUN.test(phrase)) return hasSelection ? {} : null;
  if (SOURCE_MENTION.test(phrase)) return null;
  if (phrase.length > QUICK_PHRASE_MAX_CHARS) return null;
  if (phrase.split(/\s+/u).length > QUICK_PHRASE_MAX_WORDS) return null;
  if (CLAUSE_TAIL.test(phrase) || RESIDUAL_TARGET.test(phrase)) return null;

  return { text: phrase };
}

function matchDefine(body: string, hasSelection: boolean): { text?: string } | null {
  if (BARE_DEFINE.test(body)) return hasSelection ? {} : null;

  for (const pattern of DEFINE_PATTERNS) {
    const match = pattern.exec(body);
    if (!match) continue;
    const phrase = resolvePhrase(match[1] ?? '', hasSelection);
    if (phrase) return phrase;
  }

  return null;
}

function matchTranslation(
  body: string,
  explicitTarget: boolean,
  hasSelection: boolean,
): { text?: string } | null {
  // "what is X in Spanish" is a translation only because `splitTarget` found
  // the language. Without a target it is a general question for the agent.
  if (explicitTarget) {
    const whatIs = WHAT_IS.exec(body);
    if (whatIs) {
      const phrase = resolvePhrase(whatIs[1] ?? '', hasSelection);
      if (phrase) return phrase;
    }
  }

  const verb = TRANSLATE_VERB.exec(body);
  if (verb) {
    const phrase = resolvePhrase(verb[1] ?? '', hasSelection);
    if (phrase) return phrase;
  }

  if (BARE_TRANSLATE.test(body)) return hasSelection ? {} : null;
  if (/^(?:how\s+(?:do|would)\s+you\s+say|c[oó]mo\s+se\s+dice)[?.!]*$/iu.test(body)) {
    return hasSelection ? {} : null;
  }

  return null;
}

/** Spanish goals default to Spanish output and English goals to English. */
function goalLanguage(goal: string): string {
  const spanish =
    /[¿¡ñáéíóúü]/iu.test(goal) ||
    /\b(?:significa|significado|traduce|traducir|quiere\s+decir|se\s+dice|palabra|definici[oó]n)\b/iu.test(
      goal,
    );
  return spanish ? 'es' : 'en';
}

/**
 * Classify one typed goal. Returns null whenever the goal could need the book,
 * retrieval, multiple steps or more than one answer.
 */
export function classifyQuickIntent(goal: string, hasSelection: boolean): QuickIntent | null {
  const text = normalizeGoal(goal);
  if (!text) return null;
  // Spanish opens a question with `¿`; the patterns match the words, not the
  // inverted mark. Keep the original for language detection.
  const matchable = text.replace(/^[¿¡]+\s*/u, '');
  if (!matchable) return null;
  if (text.length > QUICK_GOAL_MAX_CHARS) return null;
  if (text.split(/\s+/u).length > QUICK_GOAL_MAX_WORDS) return null;
  if ((text.match(/\?/gu) ?? []).length > 1) return null;
  if (/[.!?…]\s+\S/u.test(text)) return null;
  if (AGENT_START.test(matchable) && !SAY_GOAL.test(matchable)) return null;

  const { body, target } = splitTarget(matchable);
  const targetLang = target ?? goalLanguage(text);

  // "how do you say X in Spanish" is a translation even though it opens with
  // "how". It is checked first so the agent-start rejection cannot eat it.
  const say = EXPLICIT_SAY.exec(body);
  if (say) {
    const phrase = resolvePhrase(say[1] ?? '', hasSelection);
    return phrase
      ? { kind: 'translate', ...phrase, targetLang }
      : null;
  }

  const define = matchDefine(body, hasSelection);
  if (define) return { kind: 'define', ...define, targetLang };

  const translate = matchTranslation(body, Boolean(target), hasSelection);
  if (translate) return { kind: 'translate', ...translate, targetLang };

  return null;
}
