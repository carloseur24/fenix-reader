import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Playwright global setup: generate the fixtures once.
 *
 * The EPUBs come from the repo's own Python builder (see make_fixtures.py), so
 * a fresh checkout needs `.venv` (PyMuPDF) before the first full e2e run. The
 * unit/security fixtures are committed; the large and optional corpus is not.
 * Existing fixtures are reused; delete `tests/fixtures/generated` to regenerate.
 *
 * `RR_SKIP_FIXTURES=1` is for CI jobs that only run the security platform spec:
 * it boots the config without a Python venv or a generated corpus.
 */
export default function globalSetup(): void {
  if (process.env.RR_SKIP_FIXTURES === '1') return;

  const here = path.dirname(fileURLToPath(import.meta.url));
  const reader = path.resolve(here, '../..');
  const repo = process.env.FORGE_REPO ?? path.resolve(reader, '../resource-creator-pipeline');
  const generated = path.join(here, 'generated');
  // Only the Python builder creates this file; it is deliberately not
  // committed, so it is the marker for "the full corpus was generated".
  const marker = path.join(generated, 'fat-96mb.pdf');

  if (existsSync(marker)) return;

  const python = process.env.RR_PYTHON ?? path.join(repo, '.venv/bin/python');
  execFileSync(python, [path.join(here, 'make_fixtures.py')], {
    cwd: repo,
    stdio: 'inherit',
  });
}
