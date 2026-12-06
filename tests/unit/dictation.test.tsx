/**
 * Dictation state machine against a mocked SpeechRecognition.
 *
 * The hook never persists anything; the note composer inserts only `final`
 * deltas. These tests pin the state transitions that make that safe.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useDictation, type UseDictationResult } from '../../src/lib/voice/use-dictation';
import { appendTranscript } from '../../src/lib/voice/transcript';

type ResultSpec = { text: string; final: boolean };

class MockRecognition {
  static instances: MockRecognition[] = [];

  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  lang = '';
  onstart: (() => void) | null = null;
  onresult: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onend: (() => void) | null = null;
  aborted = false;
  started = 0;

  start(): void {
    this.started += 1;
    MockRecognition.instances.push(this);
    this.onstart?.();
  }

  stop(): void {
    this.onend?.();
  }

  abort(): void {
    this.aborted = true;
  }

  emitResult(results: ResultSpec[], resultIndex = 0): void {
    const list: Record<number, unknown> = {};
    results.forEach((result, index) => {
      list[index] = {
        isFinal: result.final,
        length: 1,
        0: { transcript: result.text, confidence: 0.9 },
      };
    });
    this.onresult?.({
      resultIndex,
      results: Object.assign(list, { length: results.length }),
    });
  }

  emitError(error: string): void {
    this.onerror?.({ error });
  }

  emitEnd(): void {
    this.onend?.();
  }
}

let api: UseDictationResult | null = null;
let root: Root | null = null;
let container: HTMLDivElement | null = null;

function Harness() {
  api = useDictation();
  return null;
}

async function flush(ms = 0): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function mount(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<Harness />);
  });
  await flush(5);
}

beforeEach(async () => {
  MockRecognition.instances = [];
  api = null;
  (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition = MockRecognition;
  (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition =
    MockRecognition;
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
  await mount();
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition;
  delete (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => 'visible',
  });
});

describe('useDictation', () => {
  it('keeps interim text out of the committed transcript', async () => {
    await act(async () => api!.start());
    const recognition = MockRecognition.instances.at(-1)!;
    expect(api!.listening).toBe(true);

    await act(async () => recognition.emitResult([{ text: 'half a thought', final: false }]));
    await flush(5);
    expect(api!.interim).toBe('half a thought');
    expect(api!.final).toBe('');

    await act(async () => recognition.emitResult([{ text: 'half a thought', final: true }]));
    await flush(5);
    expect(api!.final).toBe('half a thought');
    expect(api!.interim).toBe('');
  });

  it('restarts once per end event while the session is active', async () => {
    await act(async () => api!.start());
    expect(MockRecognition.instances).toHaveLength(1);

    await act(async () => MockRecognition.instances[0]!.emitEnd());
    await flush(320);
    expect(MockRecognition.instances).toHaveLength(2);
    expect(api!.listening).toBe(true);

    // Two `end` events on the current instance must queue one restart, not two.
    await act(async () => {
      MockRecognition.instances[1]!.emitEnd();
      MockRecognition.instances[1]!.emitEnd();
    });
    await flush(400);
    expect(MockRecognition.instances).toHaveLength(3);

    await act(async () => api!.stop());
  });

  it('stops the loop on not-allowed and never retries', async () => {
    await act(async () => api!.start());
    const recognition = MockRecognition.instances[0]!;

    await act(async () => recognition.emitError('not-allowed'));
    await flush(10);
    expect(api!.listening).toBe(false);
    expect(api!.error).toBe('errors.dictationPermission');

    await flush(1000);
    expect(MockRecognition.instances).toHaveLength(1);
    expect(recognition.aborted).toBe(true);
  });

  it('keeps listening silently on no-speech', async () => {
    await act(async () => api!.start());
    const recognition = MockRecognition.instances[0]!;

    await act(async () => recognition.emitError('no-speech'));
    await flush(10);
    expect(api!.error).toBeNull();
    expect(api!.listening).toBe(true);

    await act(async () => api!.stop());
  });

  it('aborts the recognizer when the tab becomes hidden', async () => {
    await act(async () => api!.start());
    const recognition = MockRecognition.instances[0]!;

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await flush(10);

    expect(api!.listening).toBe(false);
    expect(api!.notice).toBe('errors.dictationHidden');
    expect(recognition.aborted).toBe(true);
  });

  it('reports unsupported when the constructor is missing', async () => {
    await act(async () => {
      root?.unmount();
    });
    delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition;
    delete (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(<Harness />);
    });
    await flush(5);

    expect(api!.supported).toBe(false);
    expect(api!.listening).toBe(false);
  });
});

describe('appendTranscript', () => {
  it('uses one space between chunks and trims a leading space', () => {
    expect(appendTranscript('', ' hello')).toBe('hello');
    expect(appendTranscript('hello', 'world')).toBe('hello world');
    expect(appendTranscript('hello ', ' world')).toBe('hello world');
  });
});
