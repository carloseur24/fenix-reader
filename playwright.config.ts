import { defineConfig, devices } from '@playwright/test';

/**
 * The E2E port is configurable so a local `pnpm dev:phone` on 4321 does not
 * force the suite to stop. CI keeps the default.
 */
const PORT = Number(process.env.E2E_PORT ?? 4321);

/**
 * End-to-end tests run against the production build served by `astro preview`
 * on localhost (a secure context, so IndexedDB, WebCrypto and the service
 * worker all behave as they do on the deployed site).
 *
 * The preview server needs the same `/read/<id>` → `/read/offline` rewrite the
 * host provides in production; `configurePreviewServer` in astro.config.mjs
 * applies it. If it ever stops doing so, every reader test fails loudly.
 */
export default defineConfig({
  testDir: './tests/e2e',
  globalSetup: './tests/fixtures/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'tests/report' }]],
  outputDir: 'tests/test-results',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
    // Mobile viewport is part of the contract, not a device emulation detail.
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  },
  projects: [
    {
      name: 'chrome',
      // Chrome is installed on this host; channel:'chrome' avoids downloading
      // a second Chromium. Falls back to bundled Chromium if that changes.
      use: { channel: 'chrome' },
    },
  ],
  webServer: {
    command: `npm run build && npm run preview -- --port ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 240_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
