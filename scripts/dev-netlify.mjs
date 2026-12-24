#!/usr/bin/env node
/**
 * Local hosted-mode development.
 *
 * `pnpm dev` (or `npm run dev`; plain Astro) remains BYOK: there is no
 * function runtime, so a `hosted` build has no `/api/ai` to call. Use this
 * script when you want the hosted transport locally:
 *
 *   npm run dev:netlify
 *
 * It runs `netlify dev` (through npx, so no new dependency), which serves the
 * Astro dev server behind the Netlify proxy and mounts
 * `netlify/functions/*` at `/api/*`. Open the Netlify Dev URL it prints, not
 * the raw Astro port.
 *
 * Put server-only values in `.env` (never commit it):
 *
 *   PUBLIC_AI_MODE=hosted
 *   AI_BASE_URL=https://<openai-compatible-base>
 *   AI_API_KEY=<server secret>
 *   AI_MODEL=<pinned model id>
 *
 * Netlify Dev loads `.env` into the function process; Astro/Vite still exposes
 * only `PUBLIC_*` values to the browser. `AI_REQUIRE_AUTH` and `AI_DEV_TOKEN`
 * are optional for local work: leave both unset to test anonymously behind the
 * per-IP rate limit. Tests mock the gateway; no test calls a real provider.
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const args = ['--yes', 'netlify-cli', 'dev', '--offline'];

function readEnvKeys() {
  try {
    const text = readFileSync('.env', 'utf8');
    const keys = new Map();
    for (const line of text.split(/\r?\n/)) {
      const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
      if (match) keys.set(match[1], match[2].trim());
    }
    return keys;
  } catch {
    return null;
  }
}

function printHostedNotes() {
  const env = readEnvKeys();
  if (!env) {
    console.log(
      [
        'No .env found. Create one for hosted local testing:',
        '  PUBLIC_AI_MODE=hosted',
        '  AI_BASE_URL=https://<openai-compatible-base>',
        '  AI_API_KEY=<server secret>',
        '  AI_MODEL=<pinned model id>',
        'Without the AI_* variables, /api/ai answers 503 not_configured.',
      ].join('\n'),
    );
    return;
  }

  const unquote = (value) => (value ?? '').replace(/^['"]|['"]$/g, '');
  if (unquote(env.get('PUBLIC_AI_MODE')).toLowerCase() !== 'hosted') {
    console.warn(
      'PUBLIC_AI_MODE is not "hosted" in .env; the browser will still use the BYOK path.',
    );
  }
  for (const key of ['AI_BASE_URL', 'AI_API_KEY', 'AI_MODEL']) {
    if (!env.get(key)) {
      console.warn(`${key} is missing from .env; /api/ai will answer 503 not_configured.`);
    }
  }
  if (
    unquote(env.get('AI_REQUIRE_AUTH')).toLowerCase() === 'true' ||
    env.get('AI_DEV_TOKEN')
  ) {
    console.warn(
      'AI_REQUIRE_AUTH/AI_DEV_TOKEN is set: browser requests need a bearer token and will 401 until the Plan 9 auth seam is wired.',
    );
  }
}

printHostedNotes();
console.log('\nStarting Netlify Dev. `pnpm dev`/`npm run dev` remain the BYOK-only Astro server.\n');

const child = spawn(npx, args, {
  stdio: 'inherit',
  env: process.env,
  // `.cmd` shims need a shell on Windows; the args are fixed and simple.
  shell: process.platform === 'win32',
});

child.on('error', (error) => {
  console.error(`Could not start Netlify Dev: ${error.message}`);
  console.error('Install or run it directly with: npx netlify-cli dev');
  process.exit(1);
});

child.on('exit', (code, signal) => {
  // A signalled child (Ctrl-C) is a normal end for a dev server.
  process.exit(code ?? (signal ? 0 : 1));
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal));
}
