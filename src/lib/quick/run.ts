/**
 * The one fast call: define or translate a selection, with a deadline and a
 * cache, never a planner.
 *
 * Lifecycle:
 *   1. normalise the selection and resolve the build's transport (BYOK or the
 *      hosted `/api/ai` gateway) through `QuickConnection`;
 *   2. look in the in-memory cache before decrypting a key or opening a socket;
 *   3. stream one bounded request (320 tokens, temperature 0.2) and forward
 *      raw deltas for the loading line;
 *   4. parse a complete envelope, or degrade a malformed one to raw text.
 *
 * Deadlines:
 *   - 5 s soft: if no token has arrived, abort. A request that has not started
 *     answering is not worth another seven seconds.
 *   - 12 s hard: abort even while tokens are arriving.
 *   - On either abort, text already received is kept when it contains a
 *     complete, usable JSON envelope. A half-written object is not enough.
 *   - A caller abort (Stop) always propagates as `aborted`; it is not a
 *     timeout and must not be cached.
 *
 * Errors are the existing `ByokError` taxonomy. Only a malformed model reply is
 * swallowed; provider, network and deadline failures are thrown for the panel
 * to render and retry.
 *
 * No browser API at module scope.
 */

import { getAiConfig } from '../ai/config';
import {
  abortedError,
  configError,
  isByokError,
  parseError,
  timeoutError,
  toByokError,
} from '../byok/errors';
import { requireProviderKey } from '../byok/keys';
import { baseUrlFor, loadPrefs, modelFor } from '../byok/prefs';
import { requireProvider, type ProviderDef } from '../byok/providers';
import { proxyEnabled, streamChat } from '../byok/stream';
import { normalizeContext, normalizeSelection } from '../selection/text';
import { getCachedQuickResult, putCachedQuickResult, quickCacheKey } from './cache';
import { parseCompleteQuickReply, parseQuickReply, type ParsedQuickReply } from './parse';
import { buildQuickPrompt } from './prompts';
import {
  QUICK_CONTEXT_LIMIT,
  QUICK_HARD_DEADLINE_MS,
  QUICK_MAX_TOKENS,
  QUICK_SOFT_DEADLINE_MS,
  QUICK_TEMPERATURE,
  QUICK_TEXT_LIMIT,
  type QuickActionRequest,
  type QuickConnection,
  type QuickKind,
  type QuickResult,
  type QuickRunOptions,
  type QuickStreamRequest,
} from './types';

function cleanLanguage(value: string | undefined): string {
  return (typeof value === 'string' ? value : '')
    .replace(/[\r\n\t]+/gu, ' ')
    .trim()
    .slice(0, 40);
}

function providerOrConfigError(id: string): ProviderDef {
  try {
    return requireProvider(id);
  } catch (error) {
    throw configError(error instanceof Error ? error.message : 'Unknown provider.');
  }
}

/**
 * The BYOK transport. The key is decrypted inside `stream`, so a cache hit
 * never touches the key store. `custom` keeps the same optional proxy choice
 * the agent runner uses.
 */
async function* streamByok(
  provider: ProviderDef,
  model: string,
  baseUrl: string,
  request: QuickStreamRequest,
): AsyncGenerator<string, void, void> {
  const apiKey = await requireProviderKey(provider);
  const useProxy = provider.id === 'custom' && proxyEnabled();

  const stream = streamChat({
    provider: provider.id,
    model,
    apiKey,
    ...(baseUrl ? { baseUrl } : {}),
    ...(useProxy ? { useProxy: true } : {}),
    messages: [{ role: 'user', content: request.prompt }],
    system: request.system,
    temperature: request.temperature,
    maxTokens: request.maxTokens,
    mode: 'quick',
    ...(request.signal ? { signal: request.signal } : {}),
  });

  for await (const delta of stream) yield delta;
}

/**
 * The hosted transport. The gateway owns the key and model, so this path
 * decrypts nothing and sends only the prompt, limits and request mode.
 */
async function* streamHosted(request: QuickStreamRequest): AsyncGenerator<string, void, void> {
  const stream = streamChat({
    messages: [{ role: 'user', content: request.prompt }],
    system: request.system,
    temperature: request.temperature,
    maxTokens: request.maxTokens,
    mode: 'quick',
    ...(request.signal ? { signal: request.signal } : {}),
  });

  for await (const delta of stream) yield delta;
}

/** Resolve the reader's current BYOK provider/model without decrypting a key. */
async function byokConnection(): Promise<QuickConnection> {
  const prefs = await loadPrefs();
  const provider = providerOrConfigError(prefs.provider);
  const model = modelFor(prefs, provider.id).trim();
  if (!model) throw configError(`Choose a ${provider.label} model in Chat settings first.`);

  const baseUrl = baseUrlFor(prefs, provider.id).trim();

  return {
    model,
    label: provider.label,
    stream: (request) => streamByok(provider, model, baseUrl, request),
  };
}

/**
 * Resolve the connection for this build. Hosted mode has no key or model to
 * resolve; the gateway pins both. The model id is still part of the cache key,
 * so a build that changes `PUBLIC_AI_MODEL` cannot serve an old answer.
 */
async function currentConnection(): Promise<QuickConnection> {
  const config = getAiConfig();
  if (config.mode !== 'hosted') return byokConnection();

  return {
    model: config.hostedModel || 'hosted',
    label: config.hostedProviderLabel,
    stream: (request) => streamHosted(request),
  };
}

function resultFrom(
  parsed: ParsedQuickReply,
  kind: QuickKind,
  latencyMs: number,
  cached: boolean,
): QuickResult {
  return {
    kind,
    ...(parsed.translation ? { translation: parsed.translation } : {}),
    ...(parsed.meaning ? { meaning: parsed.meaning } : {}),
    examples: parsed.examples,
    ...(parsed.registerNote ? { registerNote: parsed.registerNote } : {}),
    latencyMs,
    cached,
    ...(parsed.uncertain ? { uncertain: true } : {}),
  };
}

/**
 * Define or translate `request.text` with one streamed call.
 *
 * The promise rejects only with `ByokError`: config/auth/network/provider
 * failures and a deadline with no complete envelope. A malformed envelope is
 * returned as raw text with `degraded` hidden behind a normal `QuickResult`.
 */
export async function runQuickAction(
  request: QuickActionRequest,
  options: QuickRunOptions = {},
): Promise<QuickResult> {
  const now = options.now ?? Date.now;
  const startedAt = now();

  const kind: QuickKind = request.kind === 'translate' ? 'translate' : 'define';
  if (request.kind !== 'define' && request.kind !== 'translate') {
    throw configError('That quick action is not supported.');
  }

  const text = normalizeSelection(request.text, QUICK_TEXT_LIMIT);
  if (!text) throw configError('Select a word or phrase first.');

  const context = normalizeContext(request.context ?? '', QUICK_CONTEXT_LIMIT);
  const targetLang = cleanLanguage(request.targetLang);
  if (!targetLang) throw configError('Choose a target language first.');
  const sourceLang = cleanLanguage(request.sourceLang) || undefined;

  if (request.signal?.aborted) throw abortedError();

  const connection = options.connection ?? (await currentConnection());
  if (request.signal?.aborted) throw abortedError();

  const key = quickCacheKey({ kind, text, context, targetLang, model: connection.model });
  const cached = getCachedQuickResult(key, now());
  if (cached) {
    return { ...cached, latencyMs: Math.max(0, now() - startedAt), cached: true };
  }

  const finish = (parsed: ParsedQuickReply): QuickResult => {
    const result = resultFrom(parsed, kind, Math.max(0, now() - startedAt), false);
    putCachedQuickResult(key, result, now());
    return result;
  };

  const prompt = buildQuickPrompt({
    kind,
    text,
    context,
    targetLang,
    ...(sourceLang ? { sourceLang } : {}),
  });

  const controller = new AbortController();
  const label = connection.label ?? 'The model';
  let abortedBy: 'caller' | 'soft' | 'hard' | null = null;

  // The transport is expected to observe `controller.signal`. This promise is
  // the backstop: even a transport that ignores the signal cannot make the
  // panel wait past a deadline.
  let rejectWake: ((reason: string) => void) | undefined;
  const wake = new Promise<never>((_, reject) => {
    rejectWake = reject;
  });
  // The timers are cleared on the normal path, but a timer can fire in the
  // same turn as completion and reject after the last race has settled.
  void wake.catch(() => {});

  const abortWith = (reason: 'caller' | 'soft' | 'hard') => {
    if (controller.signal.aborted) return;
    abortedBy = reason;
    controller.abort();
    rejectWake?.(reason);
  };

  const forwardAbort = () => abortWith('caller');
  request.signal?.addEventListener('abort', forwardAbort, { once: true });
  // The signal can abort between the check above and this listener.
  if (request.signal?.aborted) forwardAbort();

  let sawDelta = false;
  // Deadlines are end to end: connection resolution and prompt building already
  // consumed part of the 5 s / 12 s budget.
  const elapsed = Math.max(0, now() - startedAt);
  const softBudget = Math.max(
    0,
    (options.softDeadlineMs ?? QUICK_SOFT_DEADLINE_MS) - elapsed,
  );
  const hardBudget = Math.max(
    0,
    (options.hardDeadlineMs ?? QUICK_HARD_DEADLINE_MS) - elapsed,
  );
  let softTimer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => {
    if (!sawDelta) abortWith('soft');
  }, softBudget);
  const hardTimer: ReturnType<typeof setTimeout> = setTimeout(() => {
    abortWith('hard');
  }, hardBudget);

  let raw = '';
  let finished = false;

  try {
    const iterator = connection
      .stream({
        system: prompt.system,
        prompt: prompt.prompt,
        maxTokens: QUICK_MAX_TOKENS,
        temperature: QUICK_TEMPERATURE,
        signal: controller.signal,
      })
      [Symbol.asyncIterator]();

    try {
      for (;;) {
        // `wake` rejects at a deadline or on caller abort, so a stalled
        // transport cannot hold the promise open.
        const next = await Promise.race([iterator.next(), wake]);
        if (next.done) {
          finished = true;
          break;
        }
        if (controller.signal.aborted) break;

        const delta = next.value;
        if (typeof delta !== 'string' || delta.length === 0) continue;

        raw += delta;
        if (!sawDelta) {
          sawDelta = true;
          if (softTimer !== undefined) {
            clearTimeout(softTimer);
            softTimer = undefined;
          }
        }

        try {
          request.onDelta?.(delta);
        } catch {
          // Rendering a delta is best-effort; the call must keep going.
        }
      }
    } finally {
      if (!finished) {
        // A deadline or a throw must still close the transport. Do not await
        // it: a transport that ignored the signal may never resolve `return`.
        try {
          const closing = iterator.return?.(undefined as never);
          if (closing) void Promise.resolve(closing).catch(() => {});
        } catch {
          // The original error is the one worth reporting.
        }
      }
    }
  } catch (error) {
    if (abortedBy === 'caller' || request.signal?.aborted) throw abortedError();

    if (abortedBy === 'soft' || abortedBy === 'hard') {
      const partial = parseCompleteQuickReply(raw, kind);
      if (partial) return finish(partial);
      throw timeoutError(label);
    }

    if (isByokError(error)) throw error;
    throw toByokError(error, label);
  } finally {
    if (softTimer !== undefined) clearTimeout(softTimer);
    clearTimeout(hardTimer);
    request.signal?.removeEventListener('abort', forwardAbort);
  }

  if (abortedBy === 'caller' || request.signal?.aborted) throw abortedError();

  if (abortedBy === 'soft' || abortedBy === 'hard') {
    // The abort may have raced the last `done`; a complete envelope is still
    // a usable answer.
    const partial = parseCompleteQuickReply(raw, kind);
    if (partial) return finish(partial);
    throw timeoutError(label);
  }

  const parsed = parseQuickReply(raw, kind);
  if (parsed.degraded && !parsed.translation && !parsed.meaning) {
    throw parseError(label, 'The quick answer was empty.');
  }

  return finish(parsed);
}
