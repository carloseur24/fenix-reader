import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Playwright global setup: generate the fixtures once.
 *
 * The EPUBs come from the repo's own Python builder (see make_fixtures.py), so
 * a fresh checkout needs `.venv` (PyMuPDF) before the first e2e run. Existing
 * fixtures are reused; delete `tests/fixtures/generated` to regenerate.
 */
export default function globalSetup(): void {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const reader = path.resolve(here, '../..');
  const repo = process.env.FORGE_REPO ?? path.resolve(reader, '../resource-creator-pipeline');
  const generated = path.join(here, 'generated');
  const marker = path.join(generated, 'three-chapter.epub');

  if (existsSync(marker)) return;

  const python = process.env.RR_PYTHON ?? path.join(repo, '.venv/bin/python');
  execFileSync(python, [path.join(here, 'make_fixtures.py')], {
    cwd: repo,
    stdio: 'inherit',
  });
}
