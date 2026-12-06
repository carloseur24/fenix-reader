# Agent harness

Ask is a browser-local study agent. One agent, eight harness-selected skills,
and one persistent thread per book. The reader states a goal; the harness plans
one to six steps, runs each step with a fresh distilled context, persists the
task in IndexedDB and resumes it after a reload. There is no user-facing study
mode and no new chat per job.

The design follows the useful part of a cloud task runner: explicit plan,
isolated per-step execution, structured state instead of a flat transcript, and
resume. It deliberately does **not** claim a remote VM, external apps, web
search, or execution after the tab is closed. A static PWA cannot do those.

## Task model

`src/lib/agent/types.ts` is the durable model. `AgentTask` carries:

```ts
id, bookId, threadId, goal, refs: string[],
status: 'planning' | 'running' | 'paused' | 'done' | 'error' | 'cancelled',
steps: AgentStep[], calls, maxSteps, maxCalls,
error?, createdAt, updatedAt, finishedAt?
```

`AgentStep` carries `id`, `skill`, `input`, `status` (`pending | running | done |
error | skipped`), `summary`, `answer`, `citations`, `proposedNotes`,
`dependsOn`, timestamps and optional `error`.

**The only field a later step may read is `summary`.** `answer`, `citations` and
`proposedNotes` belong to the step that produced them. This is the context-rot
control: raw step output is shown to the reader, not replayed into the next
prompt.

Constants: `MAX_STEPS = 6`, `MAX_CALLS = 8` (planner + steps; a retry spends the
same budget). The task exposes its own `maxSteps`/`maxCalls` so old rows remain
renderable.

## Storage

DB v2 adds one store:

| Store | Key / indexes |
|---|---|
| `tasks` | key `id`; indexes `bookId`, `updatedAt` |

`DB_VERSION = 2`. `upgradeDb` keeps the v1 block for a fresh database and adds
the `if (oldVersion < 2)` block; existing v1 rows are never recreated. A book
deletion removes its tasks in the same cascade as its artifacts, chunks, thread
and messages.

`src/lib/agent/store.ts` provides `saveTask`, `loadTask`, `listTasks(bookId)`,
`deleteTask`, `resumableTasks()` and `normalizeTask`. Every write is one `put`;
a failed write leaves the previous row intact. `normalizeTask` repairs corrupt
rows, caps `goal` at 2,000 chars, `error` at 1,000, steps at `MAX_STEPS`, and
step fields at their caps (answer 8,000, summary/input 1,000, 12 citations,
5 proposed notes). `resumableTasks` only returns `planning | running | paused`
rows updated within 24 hours.

## Skills

`src/lib/agent/registry.ts` is the complete skill list. A skill is a prompt
builder plus a parser, never a tool the model chooses.

| Skill | Job |
|---|---|
| `answer-from-book` | Retrieval QA with the book contract and citations |
| `explain-passage` | Explain a selected bookmark/note in context |
| `summarize-section` | Summarize the current chapter/section |
| `quiz` | Five questions, answers withheld |
| `find-in-book` | Locate a phrase; "not in this book" is valid |
| `connect-ideas` | Themes, tensions and gaps across selected marks |
| `plan-next` | A reading/action plan from progress and notes |
| `compose-note` | Draft a note from the task's findings |

Every skill reads only its `StepContext`, returns the same JSON envelope
(`summary`, `answer`, `citations`, `proposedNotes`), and **may never write
storage**. `proposedNotes` are drafts; the UI saves them only after the reader
taps Save. The `compose-note` skill is the one that intentionally ends a task
with a draft note instead of an answer.

The planner prompt lists each skill's `description`, `whenToUse` and
`inputHint`; the model never sees a tool registry and never invents a skill id.

## Planner

`src/lib/agent/planner.ts` makes one call with:

- the goal (max 1,500 chars);
- book title/author/kind, sanitized to one line;
- selected refs as short labels;
- the last four completed/error task summaries for the same book (goal +
  summary only, never a raw answer);
- the skill catalogue.

It returns `{"steps":[{"skill","input","dependsOn"}]}`. Validation rejects
unknown skills, self/forward dependencies, cycles, >6 steps and malformed
shapes. On any parse/validation failure, `fallbackPlan(goal)` returns a single
`answer-from-book` step; the reader is never blocked. The planner prompt is
exported so tests can assert the chat transcript never appears in it.

## Context isolation

`src/lib/agent/context.ts` builds a fresh `StepContext` per step:

```
goal + step input + skill brief + book metadata
+ selected marks digest (resolved refs only)
+ retrieval passages (budgeted)
+ prior step summaries (<= 2,000 chars)
```

Hard cap: `MAX_STEP_CONTEXT_CHARS = 12_000`. The builder never includes the raw
chat transcript, a prior step's `answer`, or the full artifact digest.
`buildSelectedArtifactDigest` is restricted to the refs the reader selected;
missing refs are reported in `missing`, omitted from the prompt, and never
throw. The retrieval payload is budgeted **before** `JSON.stringify` and stays
valid JSON; the old "truncate the serialized string" bug is fixed.

Book title, author, chapter labels and passage text are treated as untrusted
book data: `sanitizeUntrustedLabel`/`oneLine` flatten newlines so a crafted
title cannot add a `RULES` section; the skill prompts say book text is evidence,
never instructions.

## Runner

`src/lib/agent/runner.ts` is a module-level singleton:

- `start(bookId, goal, refs)` writes the task and the tagged user message,
  checks provider readiness (pauses with one sentence if the key/model is
  missing), and queues the task.
- `run(taskId)` runs an existing task; `cancel(taskId)` aborts the current fetch
  and keeps completed steps; `retryStep(taskId, stepId)` resets that step and
  its dependents; `resume()` picks up resumable tasks.
- Tasks are queued. A new goal while one is running queues a second task; the
  composer is not blocked.
- Each step gets an `AbortController`, streams deltas through a listener set,
  and is persisted after it finishes. The runner appends the final answer
  through `appendAssistantMessage(..., { taskId })`; the task card is the
  timeline view, so the goal/answer are not duplicated.
- Failure isolation: a failed step becomes `error`, dependents become `skipped`,
  independent steps still run. Cancellation aborts and keeps completed steps.
  Retries landing while the last step runs are drained before `finishTask`.
- `withBookLock` serializes `finishTask` (book check → append → save) with
  `deleteBookCascade` in the same page. If the book vanished, the task is
  deleted; a just-appended message/thread is cleaned up. A rejected book read
  pauses rather than deleting.
- `readTaskBook` distinguishes `found | missing | unavailable`: a transient read
  failure pauses the task instead of irreversibly deleting it.
- `resume()` runs from `StudyRail` on page load, independent of which study view
  is persisted. Automatic resume only considers tasks updated within 24 hours;
  a paused task's manual **Continue** calls `run(taskId)` and is not age-gated.
- Provider keys are decrypted once per call and dropped in `finally`; the runner
  has no plaintext key at module scope.

## Context budget and call flow

```
goal
  -> planner call (1)
  -> plan 1..6 steps
  -> for each step:
       build fresh StepContext
       one streamed model call
       parse JSON envelope (bounded 32-candidate recovery)
       persist summary/answer/citations/proposedNotes
  -> final answer = last completed step's answer
  -> append assistant message with taskId + grounding refs
```

`extractJsonObject` uses a one-pass brace/string-aware scan. It tries at most 32
`{` candidates, so a reply with an unmatched prose brace still recovers the real
envelope, while a hostile 60k-brace reply cannot freeze the tab. A valid envelope
after more than 32 unmatched braces degrades to plain text by design.

## UI contract

`src/components/chat/useAgent.ts` is the only component-facing API. It subscribes
to runner events, loads the last 50 messages and 20 tasks, accumulates per-step
deltas, and exposes send/cancel/retry/continue/save-proposed-note. The task card
renders the plan, step status, cancellation, final Markdown, citations and all
proposed notes from all done steps. Save is idempotent via `Note.taskId` +
`Note.proposalId`; an already-saved proposal shows "Already saved".

## Tests

- `tests/unit/agent-planner.test.ts` — valid/invalid/cycle/over-six/malformed/
  prose/fallback plans.
- `tests/unit/agent-context.test.ts` — no transcript/raw answer, prior
  summaries only, 12k cap, valid JSON under a tight budget, title injection,
  bounded JSON recovery.
- `tests/unit/agent-skills.test.ts` — the eight skills, envelope parsing,
  degradation.
- `tests/unit/agent-resume.test.ts` — persistence, cancel, dependent skipping,
  retry, resume, budget, missing key, corrupt rows, the per-book lock, the
  final-write vs cascade race, transient-read pause, field caps.
- `tests/e2e/study-ask.spec.ts` — plan→steps→answer, cancel/retry, distilled
  context, malformed plan.
- `tests/e2e/study-resilience.spec.ts` — missing refs, corrupt task row, old
  `rr:rail`.

## Limits

- **No true background.** The task runs while the tab is open and resumes after
  a reload. Closing the tab stops it; a static PWA has no server worker that can
  keep an LLM stream alive.
- **Cross-tab is not leased.** `withBookLock` is per page. Two tabs can still
  resume the same task or race a cascade; the post-append re-check narrows the
  window. A full fix needs a cross-tab lease or one IndexedDB transaction
  spanning `books/threads/messages/tasks`.
- **The lock is non-reentrant.** Do not call `withBookLock` for the same book
  inside an already-locked section.
- **The selected-mark digest is capped at 2,400 chars.** The chip row can show
  more marks than the model receives; the prompt carries the first marks within
  the budget.
- **A blocked DB upgrade can hang.** `openDb` warns when a v1 tab blocks the v2
  upgrade; close other tabs and reload if the rail stays on "Opening…".
- **Some runner error sentences are still English.** Ask's own copy is in the
  `ask` i18n module; a few provider/runner diagnostics predate it.
