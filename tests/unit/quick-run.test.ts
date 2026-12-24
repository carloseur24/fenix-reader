/**
 * The quick define/translate engine.
 *
 * Only the transport is injected: no provider, no network, no IndexedDB. The
 * tests pin the one-call budget, the cache, the caller-abort rule and the two
 * deadlines (soft first-token, hard ceiling).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_TOKENS, clampMaxTokens } from '../../src/lib/byok/stream';
import {
  QUICK_MAX_TOKENS,
  QUICK_TEMPERATURE,
  clearQuickCache,
  getCachedQuickResult,
  quickCacheKey,
  quickCacheSize,
  runQuickAction,
  type QuickConnection,
  type QuickKind,
  type QuickStreamRequest,
} from '../../src/lib/quick';

function connection(
  model: string,
  chunks: readonly string[],
  requests: QuickStreamRequest[] = [],
): QuickConnection {
  return {
    model,
    label: 'Test provider',
    stream(request) {
      requests.push(request);
      return (async function* () {
        for (const chunk of chunks) yield chunk;
      })();
    },
  };
}

function stalledConnection(model = 'test-model'): QuickConnection {
  return {
    model,
    label: 'Test provider',
    stream() {
      return (async function* () {
        await new Promise<void>(() => {
          // Deliberately never resolves.
        });
      })();
    },
  };
}

const DEFINE_ANSWER = JSON.stringify({
  meaning: 'A reused manuscript leaf.',
  examples: [{ source: 'The palimpsest.', target: 'El palimpsesto.' }],
});

beforeEach(() => {
  clearQuickCache();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('clampMaxTokens', () => {
  it('clamps to 1..2048 and treats NaN as the provider default', () => {
    expect(MAX_TOKENS).toBe(2_048);
    expect(clampMaxTokens(undefined)).toBe(MAX_TOKENS);
    expect(clampMaxTokens(Number.NaN)).toBe(MAX_TOKENS);
    expect(clampMaxTokens(0)).toBe(1);
    expect(clampMaxTokens(-10)).toBe(1);
    expect(clampMaxTokens(1)).toBe(1);
    expect(clampMaxTokens(320)).toBe(320);
    expect(clampMaxTokens(320.9)).toBe(320);
    expect(clampMaxTokens(2_048)).toBe(MAX_TOKENS);
    expect(clampMaxTokens(5_000)).toBe(MAX_TOKENS);
  });
});

describe('runQuickAction: one bounded call', () => {
  it('sends 320 tokens at temperature 0.2 and parses the streamed envelope', async () => {
    const requests: QuickStreamRequest[] = [];
    const deltas: string[] = [];
    const result = await runQuickAction(
      {
        kind: 'define',
        text: '  Palimpsest  ',
        context: 'The palimpsest was reused.',
        targetLang: 'en',
        onDelta: (delta) => deltas.push(delta),
      },
      {
        connection: connection(
          'test-model',
          ['{"meaning":"A reused ', 'manuscript leaf.","examples":[]}'],
          requests,
        ),
        now: () => 1_000,
      },
    );

    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      maxTokens: QUICK_MAX_TOKENS,
      temperature: QUICK_TEMPERATURE,
    });
    expect(requests[0]!.maxTokens).toBe(320);
    expect(requests[0]!.signal).toBeInstanceOf(AbortSignal);
    expect(requests[0]!.prompt).toContain('Palimpsest');
    expect(requests[0]!.prompt).toContain('The palimpsest was reused.');
    expect(deltas).toEqual(['{"meaning":"A reused ', 'manuscript leaf.","examples":[]}']);

    expect(result).toMatchObject({
      kind: 'define',
      meaning: 'A reused manuscript leaf.',
      examples: [],
      cached: false,
      latencyMs: 0,
    });
  });

  it('returns a cache hit without opening a second stream', async () => {
    const requests: QuickStreamRequest[] = [];
    const shared = connection('test-model', [DEFINE_ANSWER], requests);
    const request = { kind: 'define' as const, text: 'palimpsest', targetLang: 'en' };

    const first = await runQuickAction(request, { connection: shared, now: () => 1_000 });
    expect(first.cached).toBe(false);

    const second = await runQuickAction(request, { connection: shared, now: () => 5_000 });
    expect(second.cached).toBe(true);
    expect(second.latencyMs).toBe(0);
    expect(second.meaning).toBe('A reused manuscript leaf.');
    expect(requests).toHaveLength(1);
  });

  it('does not serve one model the cached answer of another', async () => {
    const firstRequests: QuickStreamRequest[] = [];
    const otherRequests: QuickStreamRequest[] = [];
    const request = { kind: 'define' as const, text: 'palimpsest', targetLang: 'en' };

    const first = await runQuickAction(request, {
      connection: connection('model-a', [DEFINE_ANSWER], firstRequests),
    });
    expect(first.cached).toBe(false);

    const other = await runQuickAction(request, {
      connection: connection('model-b', [DEFINE_ANSWER], otherRequests),
    });
    expect(other.cached).toBe(false);
    expect(firstRequests).toHaveLength(1);
    expect(otherRequests).toHaveLength(1);
  });

  it('rejects missing text, a missing target language and an unknown kind before any call', async () => {
    const forbidden: QuickConnection = {
      model: 'never',
      stream() {
        throw new Error('The transport must not be called for invalid input.');
      },
    };

    await expect(
      runQuickAction({ kind: 'define', text: '   ', targetLang: 'en' }, { connection: forbidden }),
    ).rejects.toMatchObject({ kind: 'config' });

    await expect(
      runQuickAction({ kind: 'define', text: 'loop', targetLang: '   ' }, { connection: forbidden }),
    ).rejects.toMatchObject({ kind: 'config' });

    await expect(
      runQuickAction(
        { kind: 'summarize' as QuickKind, text: 'loop', targetLang: 'en' },
        { connection: forbidden },
      ),
    ).rejects.toMatchObject({ kind: 'config' });
  });

  it('propagates an already-aborted caller signal without a stream', async () => {
    const controller = new AbortController();
    controller.abort();
    let called = false;
    const forbidden: QuickConnection = {
      model: 'never',
      stream() {
        called = true;
        throw new Error('The transport must not be called after an abort.');
      },
    };

    await expect(
      runQuickAction(
        {
          kind: 'define',
          text: 'loop',
          targetLang: 'en',
          signal: controller.signal,
        },
        { connection: forbidden },
      ),
    ).rejects.toMatchObject({ kind: 'aborted' });
    expect(called).toBe(false);
  });
});

describe('runQuickAction: deadlines', () => {
  it('aborts before the first token at the soft deadline', async () => {
    vi.useFakeTimers();
    const request = { kind: 'define' as const, text: 'palimpsest', targetLang: 'en' };
    const promise = runQuickAction(request, {
      connection: stalledConnection(),
      softDeadlineMs: 100,
      hardDeadlineMs: 1_000,
      now: () => 0,
    });
    const assertion = expect(promise).rejects.toMatchObject({ kind: 'timeout' });

    await vi.advanceTimersByTimeAsync(100);
    await assertion;
  });

  it('keeps the soft deadline from firing after the first token', async () => {
    vi.useFakeTimers();
    const request = { kind: 'define' as const, text: 'palimpsest', targetLang: 'en' };
    const slow: QuickConnection = {
      model: 'test-model',
      stream() {
        return (async function* () {
          yield '{"meaning":"';
          await new Promise((resolve) => setTimeout(resolve, 150));
          yield 'slow answer"}';
        })();
      },
    };

    const promise = runQuickAction(request, {
      connection: slow,
      softDeadlineMs: 100,
      hardDeadlineMs: 1_000,
      now: () => 0,
    });

    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(150);
    await expect(promise).resolves.toMatchObject({ meaning: 'slow answer', cached: false });
  });

  it('aborts at the hard deadline even while a partial answer is streaming', async () => {
    vi.useFakeTimers();
    const request = { kind: 'define' as const, text: 'palimpsest', targetLang: 'en' };
    const partial: QuickConnection = {
      model: 'test-model',
      stream() {
        return (async function* () {
          yield '{"meaning":"unfinished';
          await new Promise<void>(() => {
            // Never resolves; the hard deadline must close the wait.
          });
        })();
      },
    };

    const promise = runQuickAction(request, {
      connection: partial,
      softDeadlineMs: 100,
      hardDeadlineMs: 300,
      now: () => 0,
    });
    const assertion = expect(promise).rejects.toMatchObject({ kind: 'timeout' });

    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(300);
    await assertion;
  });

  it('keeps a complete envelope that arrived before the hard abort', async () => {
    vi.useFakeTimers();
    const request = { kind: 'define' as const, text: 'palimpsest', targetLang: 'en' };
    const completeThenHang: QuickConnection = {
      model: 'test-model',
      stream() {
        return (async function* () {
          yield JSON.stringify({ meaning: 'A complete answer.', examples: [] });
          await new Promise<void>(() => {
            // The connection goes quiet after a complete answer.
          });
        })();
      },
    };

    const promise = runQuickAction(request, {
      connection: completeThenHang,
      softDeadlineMs: 100,
      hardDeadlineMs: 300,
      now: () => 0,
    });

    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(300);
    const result = await promise;

    expect(result.meaning).toBe('A complete answer.');
    expect(result.cached).toBe(false);
    expect(
      getCachedQuickResult(
        quickCacheKey({
          kind: 'define',
          text: 'palimpsest',
          context: '',
          targetLang: 'en',
          model: 'test-model',
        }),
        0,
      ),
    ).not.toBeNull();
  });
});

describe('runQuickAction: caller abort', () => {
  it('propagates the abort and does not cache the partial answer', async () => {
    const controller = new AbortController();
    let releaseDelta: () => void = () => {};
    const sawDelta = new Promise<void>((resolve) => {
      releaseDelta = resolve;
    });
    const stalled: QuickConnection = {
      model: 'model-abort',
      stream() {
        return (async function* () {
          yield '{"meaning":"partial';
          await new Promise<void>(() => {
            // Never resolves.
          });
        })();
      },
    };

    const promise = runQuickAction(
      {
        kind: 'define',
        text: 'abort-word',
        targetLang: 'en',
        signal: controller.signal,
        onDelta: () => releaseDelta(),
      },
      { connection: stalled },
    );
    const assertion = expect(promise).rejects.toMatchObject({ kind: 'aborted' });

    await sawDelta;
    controller.abort();
    await assertion;

    expect(quickCacheSize()).toBe(0);
    expect(
      getCachedQuickResult(
        quickCacheKey({
          kind: 'define',
          text: 'abort-word',
          context: '',
          targetLang: 'en',
          model: 'model-abort',
        }),
      ),
    ).toBeNull();

    const requests: QuickStreamRequest[] = [];
    const retried = await runQuickAction(
      { kind: 'define', text: 'abort-word', targetLang: 'en' },
      { connection: connection('model-abort', ['{"meaning":"A full answer."}'], requests) },
    );
    expect(retried.cached).toBe(false);
    expect(retried.meaning).toBe('A full answer.');
    expect(requests).toHaveLength(1);
  });
});
