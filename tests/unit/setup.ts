/**
 * Unit-test environment. Imported before any app module.
 *
 * - `fake-indexeddb/auto` gives the db layer a real IDB implementation.
 * - WebCrypto: happy-dom may expose a crypto without `subtle`; the BYOK tests
 *   need Node's. Assign it only when missing so a browser build never changes.
 */
import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';

const existing = globalThis.crypto as Crypto | undefined;
if (!existing?.subtle) {
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    value: webcrypto,
  });
}

// React 19 act() support in a non-testing-library harness.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
