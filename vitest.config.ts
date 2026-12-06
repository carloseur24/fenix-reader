import { defineConfig } from 'vitest/config';

/**
 * Unit tests run in happy-dom with a fake IndexedDB (installed by the setup
 * file before any app module is imported). No browser, no network.
 *
 * `tests/security/**` runs in the same pass so `npm test` cannot silently skip
 * the proxy/platform regressions. Files that need Node declare
 * `// @vitest-environment node` at the top; the setup file is safe there.
 * `npm run test:security` runs that subset alone for the CI gate.
 */
export default defineConfig({
  test: {
    environment: 'happy-dom',
    include: ['tests/unit/**/*.test.{ts,tsx}', 'tests/security/**/*.test.ts'],
    setupFiles: ['./tests/unit/setup.ts'],
    testTimeout: 20_000,
    hookTimeout: 20_000,
    restoreMocks: true,
  },
});
