/**
 * Voice inventory helpers for Listen (TTS).
 *
 * Browser voice lists are messy: duplicates, platform aliases, remote (cloud)
 * voices and local ones mixed together, and on some browsers they populate
 * asynchronously after `voiceschanged`. The functions here only read and filter;
 * the React hook owns the subscription so this module stays framework-free.
 */

export interface VoiceFilterResult {
  voices: SpeechSynthesisVoice[];
  /** False when no voice matches the language and the full list is returned. */
  matched: boolean;
  /** Primary subtag used for matching, e.g. "en". */
  language: string;
  /** Human label for that language, e.g. "English". */
  label: string;
}

type DisplayNamesCtor = new (
  locales: string[],
  options: { type: 'language' },
) => { of(code: string): string | undefined };

/** `window.speechSynthesis` + the utterance constructor both exist. */
export function speechSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.speechSynthesis !== 'undefined' &&
    typeof window.SpeechSynthesisUtterance === 'function'
  );
}

/** Best available language for the reader; the contract has no book language. */
export function speechLanguage(): string {
  if (typeof navigator !== 'undefined' && navigator.language) {
    return navigator.language;
  }
  if (typeof document !== 'undefined' && document.documentElement.lang) {
    return document.documentElement.lang;
  }
  return 'en';
}

/** `en-US` / `en_US` → `en`. */
export function primarySubtag(language: string): string {
  const value = typeof language === 'string' ? language : '';
  const primary = value.toLowerCase().replace('_', '-').split('-')[0];
  return primary || 'en';
}

export function languageLabel(language: string): string {
  const primary = primarySubtag(language);
  const Ctor = (Intl as unknown as { DisplayNames?: DisplayNamesCtor }).DisplayNames;
  if (typeof Ctor === 'function') {
    try {
      const locale =
        typeof navigator !== 'undefined' && navigator.language
          ? navigator.language
          : 'en';
      const label = new Ctor([locale], { type: 'language' }).of(primary);
      if (label) return label;
    } catch {
      // Fall through to the subtag itself.
    }
  }
  return primary;
}

/** Remove the platform's duplicate entries (same name + language). */
export function dedupeVoices(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice[] {
  const seen = new Set<string>();
  const out: SpeechSynthesisVoice[] = [];

  for (const voice of voices) {
    const key = `${voice.name}\u0000${voice.lang}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(voice);
  }

  return out;
}

/**
 * Prefer voices in the reader's language. When none match, return the full
 * list and say so — a picker with zero options is a dead control.
 */
export function filterVoicesForLanguage(
  voices: SpeechSynthesisVoice[],
  language: string,
): VoiceFilterResult {
  const primary = primarySubtag(language);
  const matching = voices.filter(
    (voice) => primarySubtag(voice.lang) === primary,
  );

  if (matching.length === 0) {
    return {
      voices,
      matched: false,
      language: primary,
      label: languageLabel(primary),
    };
  }

  return {
    voices: matching,
    matched: true,
    language: primary,
    label: languageLabel(primary),
  };
}

/** Default selection when the reader has not picked a voice explicitly. */
export function pickDefaultVoice(
  voices: SpeechSynthesisVoice[],
  language: string,
): SpeechSynthesisVoice | null {
  const primary = primarySubtag(language);
  const matching = voices.filter(
    (voice) => primarySubtag(voice.lang) === primary,
  );

  // Do not force a mismatched voice: with no match, return null and let the
  // browser choose from the utterance's `lang`.
  return (
    matching.find((voice) => voice.default) ??
    matching.find((voice) => voice.localService) ??
    matching[0] ??
    null
  );
}

export function voiceLabel(voice: SpeechSynthesisVoice): string {
  return `${voice.name} (${voice.lang})`;
}
