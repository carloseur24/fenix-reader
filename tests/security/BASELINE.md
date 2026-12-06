# Security baseline — 2026-12-05

Phase 0 of `plans/security-remediation-2026-12-05.md`. Baseline captured on
2026-12-05 at 11:24 -04. This document records the state the audit started
from; it does not authorize a commit.

## Tree state

- Branch: `master`. Git reports `No commits yet on master`; the repository has
  zero commits and every file is untracked, including `.gitignore` itself.
- Untracked roots at the start of the audit: **18**.
  `.gitignore`, `README.md`, `astro.config.mjs`, `brand/`, `docs/`,
  `package-lock.json`, `package.json`, `plans/`, `playwright.config.ts`,
  `proxy/`, `public/`, `scripts/`, `src/`, `tests/`, `tsconfig.json`,
  `vitest.config.ts`, `offline.tmp.mjs`, `repro.tmp.mjs`.
- At baseline capture the two temporary root scripts (above) no longer exist,
  so 16 roots remain. No commit was made and no file was deleted by this
  phase.

## Drift observed during the audit — recorded, not attributed

The audit was not run against a frozen tree. The following changes were
observed. They are recorded as facts; none is attributed to a specific agent
or person because the evidence does not establish who or what caused it.

| Observation | Evidence |
|---|---|
| `offline.tmp.mjs` and `repro.tmp.mjs` disappeared from the repository root | Both paths are absent (`ls` → `No such file or directory`); their hashes were never captured |
| `dist/` was rebuilt concurrently | `dist/` and `dist/sw.js` have mtime `2026-12-05 11:11:52`; `lsof +D dist` found no open writer at 11:23 |
| `plans/covers.md` appeared | mtime `2026-12-05 11:03:51` |
| `plans/study-workspace.md` appeared | mtime `2026-12-05 10:56:13` |
| Test reports were regenerated | `tests/report/` and `tests/test-results/` have mtime `2026-12-05 11:11` |
| Source files changed during baseline capture | `src/components/player/ListenPane.tsx` mtimes `11:25:08` and `11:26:11`, SHA-256 `c1aa4cc7…` → `314cec09…` → `9295e78d…`; `src/components/artifacts/NotesPanel.tsx` mtime `11:25:35`, SHA-256 `cc65bd2c…` → `17fa90d9…` |
| Two more source files changed immediately after the final snapshot | `src/lib/agent/context.ts` mtime `11:27:22`, SHA-256 `d9443019…` → `3c5be68a…`; `src/components/artifacts/NoteComposer.tsx` mtime `11:27:43`, SHA-256 `ae81f7aa…` → `cbb38ca4…` |
| Unit-suite count differs from the plan | Plan gate expects 43/43; the captured run reports 103/103 (14 files), all passing |

The last row is also drift: the plan's expected count is stale relative to the
current tree, or tests were added after the audit. The captured result is
authoritative for this baseline. It is not attributed.

## Git actions deferred

The Phase 0 initial commit was **not** attempted: this execution is scoped to
baseline and guardrails only, and git mutations are deferred until the user
explicitly authorizes them. In particular:

- no `fenix-reader/fix-security-remediation` branch was created;
- nothing was staged or committed;
- nothing was pushed.

On resumption with authorization, stage an explicit allowlist of source,
docs, tests and config files. Never stage `node_modules/`, `dist/`, `.astro/`,
test reports, generated fixtures, or `public/music` audio.

## Ignore guardrails

Added to `.gitignore`: `.npmrc`, `/test-results/` (root only),
`playwright-report/`, `coverage/`, `.vitest/`, `*.tmp.mjs`, and the three
audio extensions `public/music/*.mp3`, `public/music/*.ogg`,
`public/music/*.m4a`.

Git's ignore syntax does not support brace expansion; the plan's
`public/music/*.{mp3,ogg,m4a}` shorthand is therefore implemented as three
explicit patterns.

Still covered and verified with `git check-ignore`: `node_modules/`, `dist/`,
`.astro/`, `.env` / `.env.*` (with `.env.example` deliberately trackable),
`tests/test-results/`, `tests/report/`, and `tests/fixtures/generated/`.
`public/music/tracks.json` remains trackable.

## Reproducibility manifest

Outside the repository, at
`/tmp/opencode/security-audit/baseline/manifest.sha256`:

- 292 files hashed: every regular file under `src/`, `public/`, `scripts/`,
  `proxy/` (286 files), plus `astro.config.mjs`, `package.json`,
  `package-lock.json`, `tsconfig.json`, `vitest.config.ts`,
  `playwright.config.ts`.
- The tree changed during Phase 0, so three snapshots were taken:
  - **Initial** at 11:24 -04: SHA-256
    `11ead2bd304a864e20f16ee65ab7d6a72c4d1661ebbe1afb3f49de4546a2c001`,
    preserved as `manifest.initial.sha256`. Its check failed only for the two
    drifted source files listed above; that log is `verify.initial.log`.
  - **Second** at 11:26 -04: SHA-256
    `6fc7591c15ad012b06acbc829fadc562461d14d558bf7980a710afaf36f17c75`,
    preserved as `manifest.second.sha256`. It passed when captured but failed
    one minute later when `ListenPane.tsx` changed again; that log is
    `verify.drift.log`.
  - **Final** at 11:27 -04: SHA-256
    `1c4680b46ae15adbed14a8dd0b8716ff1de1fc09d279ad3a1b21323d619a5009`;
    it passed 292/292 immediately after capture, but a check at 11:27:43
    (`verify.log`) found 290/292 because two more files changed after the
    snapshot.
- `git status --short --untracked-files=all` is stored at
  `/tmp/opencode/security-audit/baseline/git-status.txt`.
- Commands and scope notes: `/tmp/opencode/security-audit/baseline/README.md`.
- Verify from the repository root:
  `sha256sum -c /tmp/opencode/security-audit/baseline/manifest.sha256`.

The manifest covers content, not metadata. A concurrent session was still
active at capture time and wrote again at 11:27:22 and 11:27:43, so the final
snapshot is a point-in-time record and no longer matches the current tree. The
Phase 0 gate "the manifest matches the current `src/`" is therefore **not
met** while that session keeps writing. The initial, second and final
manifests plus `verify.initial.log` and `verify.log` preserve the evidence
that the tree was not frozen. Re-run the snapshot after writes stop.

## Runtime state

- No process was listening on ports 4321 or 4411-4417 at 11:23 -04
  (`ss -ltnp`).
- No process held an open file under `dist/` at 11:23 -04 (`lsof +D dist`), so
  the 11:11 rebuild had finished.

## Unit suite

`npm test` (`vitest run`) at 11:26 -04, against the tree after the two drifted
source files changed:

```text
 Test Files  14 passed (14)
      Tests  103 passed (103)
   Start at  11:26:29
   Duration  4.24s (environment 73%, tests 10%, transform 6%, setup 6%, worker 3%, import 2%)
```

Exit code: `0`. Full log:
`/tmp/opencode/security-audit/baseline/npm-test.log`. A first run at 11:24:31
also reported 103/103 (4.50s); that log is
`/tmp/opencode/security-audit/baseline/npm-test.initial.log`.

The plan expected 43/43. The 103/103 result is recorded without adjusting the
plan or the tests; reconciliation belongs to a later phase with explicit
authorization.
