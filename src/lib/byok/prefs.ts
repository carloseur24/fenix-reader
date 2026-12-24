/**
 * The reader's BYOK choices, persisted in `settings['byok:prefs']`.
 *
 * Kept separate from the key material on purpose: preferences are harmless,
 * keys are encrypted (see keys.ts), and a corrupt preference row must never
 * make the key store unreadable.
 *
 * `mode` is written now and displayed as a placeholder so Phase 6 can switch
 * the study prompt without changing the storage shape. Phase 5 sends the
 * baseline prompt from prompt.ts.
 */

import { getAiConfig } from '../ai/config';
import { get, put } from '../db';
import {
  DEFAULT_PROVIDER_ID,
  fallbackModel,
  getProvider,
  isProviderId,
  stripBaseUrlQuery,
  type ProviderId,
} from './providers';
import { PREFS_SETTING } from './storage';

export type StudyMode = 'explain' | 'socratic' | 'quiz' | 'apply';

export interface StudyModeDef {
  id: StudyMode;
  label: string;
  hint: string;
}

/**
 * Deprecated for UI: the agent harness has no mode control. `label`/`hint`
 * remain only because the legacy prompt builder (`study/prompt.ts`) needs a
 * plain English mode name for its fallback path; `mode` is still persisted so
 * old rows keep their shape.
 */
export const STUDY_MODES: readonly StudyModeDef[] = [
  {
    id: 'explain',
    label: 'Explain',
    hint: 'Answer from the book in plain language.',
  },
  {
    id: 'socratic',
    label: 'Socratic',
    hint: 'Ask questions before giving answers.',
  },
  {
    id: 'quiz',
    label: 'Quiz',
    hint: 'Five questions, answers held back.',
  },
  {
    id: 'apply',
    label: 'Apply',
    hint: 'Turn the idea into one 10-minute action.',
  },
];

export interface ChatPrefs {
  provider: ProviderId;
  /** 0–2 for OpenAI/Gemini; Anthropic clamps to 0–1 at request time. */
  temperature: number;
  /** Per-provider base URL overrides (custom servers, Ollama on another host). */
  baseUrls: Partial<Record<ProviderId, string>>;
  /** Last model chosen for each provider. */
  models: Partial<Record<ProviderId, string>>;
  mode: StudyMode;
  /**
   * Show per-step model latency (and task total) in the Ask timeline.
   * Off by default: it is a diagnostic for tuning the harness, not reader copy.
   */
  showTimings: boolean;
}

export const DEFAULT_PREFS: ChatPrefs = {
  provider: DEFAULT_PROVIDER_ID,
  temperature: 0.7,
  baseUrls: {},
  models: {},
  mode: 'explain',
  showTimings: false,
};

/**
 * Env-provided BYOK defaults for a build with no stored prefs.
 *
 * Applied only while `byok:prefs` has no row: the reader's first save writes
 * the whole object, so a later env change cannot move an existing reader's
 * provider, model or endpoint. No key is ever read, stored or seeded here.
 */
function envSeededPrefs(): ChatPrefs {
  const defaults = getAiConfig().byokDefaults;
  const prefs: ChatPrefs = { ...DEFAULT_PREFS, baseUrls: {}, models: {} };
  prefs.provider = defaults.provider;
  if (defaults.model) prefs.models[defaults.provider] = defaults.model;
  if (defaults.baseUrl) prefs.baseUrls[defaults.provider] = defaults.baseUrl;
  return prefs;
}

const MODE_IDS = new Set<string>(STUDY_MODES.map((mode) => mode.id));

function isMode(value: unknown): value is StudyMode {
  return typeof value === 'string' && MODE_IDS.has(value);
}

function stringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (entry === null || entry === undefined) continue;
    if (typeof entry !== 'string') continue;
    out[key] = entry;
  }
  return out;
}

function sanitize(raw: unknown): ChatPrefs {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_PREFS, baseUrls: {}, models: {} };

  const record = raw as Record<string, unknown>;
  const provider = isProviderId(record.provider) ? record.provider : DEFAULT_PROVIDER_ID;

  const temperature =
    typeof record.temperature === 'number' && Number.isFinite(record.temperature)
      ? Math.min(2, Math.max(0, record.temperature))
      : DEFAULT_PREFS.temperature;

  const baseUrls: Partial<Record<ProviderId, string>> = {};
  for (const [key, value] of Object.entries(stringRecord(record.baseUrls))) {
    // `?key=…` pasted into the base URL field is stripped before this value is
    // ever written back; the request builder rejects a query outright. An
    // unparseable URL or one carrying userinfo is blanked by the same helper,
    // because either may hide a pasted secret.
    if (isProviderId(key)) {
      const clean = stripBaseUrlQuery(value);
      if (clean) baseUrls[key] = clean;
    }
  }

  const models: Partial<Record<ProviderId, string>> = {};
  for (const [key, value] of Object.entries(stringRecord(record.models))) {
    if (isProviderId(key) && value.trim()) models[key] = value.trim();
  }

  return {
    provider,
    temperature,
    baseUrls,
    models,
    mode: isMode(record.mode) ? record.mode : DEFAULT_PREFS.mode,
    showTimings: record.showTimings === true,
  };
}

export async function loadPrefs(): Promise<ChatPrefs> {
  try {
    const row = await get('settings', PREFS_SETTING);
    // No row yet: a self-hosted build may preconfigure a provider/model/base
    // URL. The first save writes the full object and becomes authoritative.
    if (!row || row.value === null || row.value === undefined) return envSeededPrefs();
    return sanitize(row.value);
  } catch {
    // Storage blocked: chat still runs with defaults for this session.
    return envSeededPrefs();
  }
}

export async function savePrefs(prefs: ChatPrefs): Promise<ChatPrefs> {
  const clean = sanitize(prefs);
  try {
    await put('settings', {
      key: PREFS_SETTING,
      value: clean,
      updatedAt: Date.now(),
    });
  } catch {
    // Preferences are conveniences; a full quota must not break sending.
  }
  return clean;
}

export function modelFor(prefs: ChatPrefs, provider: ProviderId): string {
  const chosen = prefs.models[provider]?.trim();
  if (chosen) return chosen;
  const def = getProvider(provider) ?? getProvider(DEFAULT_PROVIDER_ID);
  return def ? fallbackModel(def) : '';
}

export function baseUrlFor(prefs: ChatPrefs, provider: ProviderId): string {
  const override = prefs.baseUrls[provider]?.trim();
  if (override) return stripBaseUrlQuery(override);
  return getProvider(provider)?.baseUrl ?? '';
}
