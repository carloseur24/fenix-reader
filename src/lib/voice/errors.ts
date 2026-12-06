/**
 * Every dictation failure becomes one actionable sentence.
 *
 * `SpeechRecognitionErrorEvent.error` is a short code, not a message. Chrome
 * uses `not-allowed` for a denied permission and `service-not-allowed` when the
 * speech service itself refuses; both are terminal for the session, because
 * retrying them is the infinite permission-prompt loop. `no-speech` and
 * `aborted` are not failures at all and produce no text.
 *
 * No browser API at module scope. Every user-facing sentence is an i18n key;
 * the component that renders it calls `t()`.
 */
import type { MessageKey } from '../../i18n';

export const DICTATION_UNSUPPORTED_HINT: MessageKey = 'errors.dictationUnsupported';

export const DICTATION_INSECURE_MESSAGE: MessageKey = 'errors.dictationInsecure';

export const DICTATION_PRIVACY_LINE: MessageKey = 'errors.dictationPrivacy';

/**
 * Codes that end the session and must never be retried automatically. An
 * unknown code is terminal too: retrying a failure we cannot name is how a
 * recognizer turns into a spin loop.
 */
export function isTerminalDictationError(code: string): boolean {
  return code !== 'no-speech' && code !== 'aborted' && code !== '';
}

function permissionMessage(secure: boolean): MessageKey {
  if (!secure) return DICTATION_INSECURE_MESSAGE;
  return 'errors.dictationPermission';
}

/**
 * Map a result error code to user copy. Returns null for the two codes that are
 * part of normal listening (`no-speech` after a pause, `aborted` by us).
 */
export function dictationErrorMessage(code: string, secure: boolean): MessageKey | null {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return permissionMessage(secure);
    case 'audio-capture':
      return 'errors.dictationNoMic';
    case 'network':
      return 'errors.dictationNetwork';
    case 'language-not-supported':
      return 'errors.dictationLanguage';
    case 'no-speech':
    case 'aborted':
      return null;
    default:
      return 'errors.dictationStopped';
  }
}

/** `start()` can throw before any event fires; map that too. */
export function dictationStartErrorMessage(error: unknown, secure: boolean): MessageKey {
  const name =
    typeof error === 'object' && error !== null && typeof (error as { name?: unknown }).name === 'string'
      ? (error as { name: string }).name
      : '';

  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return permissionMessage(secure);
    case 'NotFoundError':
      return 'errors.dictationNoMic';
    case 'NetworkError':
      return 'errors.dictationNetwork';
    default:
      return 'errors.dictationStart';
  }
}
