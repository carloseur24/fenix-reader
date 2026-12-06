/**
 * Legacy chat control types kept on the public bridge surface for callers and
 * tests that still import `AskResult`/`ChatController`.
 *
 * The current Ask surface talks to the agent runner through `useAgent`; no
 * component registers a `ChatController`. The types remain stable because the
 * bridge index is a public module, but new code should use the agent API.
 */

export type AskResult = 'sent' | 'settings' | 'busy';

export interface ChatController {
  /**
   * Send a prompt now (through the same key check as the composer).
   * `settings` means the prompt was put in the composer and Settings opened;
   * `busy` means nothing was queued (a reply is already streaming).
   */
  ask: (prompt: string) => AskResult;
  /** Put text in the composer and leave Send to the reader. */
  fill: (text: string) => void;
}
