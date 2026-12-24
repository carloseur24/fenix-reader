# Safe database migrations

`scripts/db-migrate.mjs` is the supported way to apply [`supabase/migrations/`](../../supabase/migrations).
It always takes and verifies a fresh `pg_dump` **before** touching the database,
applies every pending migration in filename order inside **one transaction**, and
records each one in the Supabase-compatible ledger
`supabase_migrations.schema_migrations` (version, name, SHA-256 checksum).

Requirements: `psql`, `pg_dump` and `pg_restore` on `PATH`, plus a server-side
Postgres connection string. Use the **session pooler** or direct connection
string from Supabase → Project Settings → Database, not the transaction pooler.

```bash
export SUPABASE_DB_URL="postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=require"
```

`SUPABASE_DB_URL` is a server secret. Never put it in a `PUBLIC_*` variable, in
`.env.example`, or in git.

## Commands

| Command | Effect |
|---|---|
| `npm run db:status` | Read-only: target, applied count, pending files |
| `npm run db:backup` | Verified backup only |
| `npm run db:migrate -- --dry-run` | Print the pending plan; no backup, no writes |
| `npm run db:migrate` | Confirm, back up, then apply all pending migrations |
| `npm run db:migrate -- --yes` | Same without the interactive confirmation (automation) |
| `node scripts/db-migrate.mjs restore <file>` | Restore a backup from `backups/supabase/` (destructive) |

## Safety behaviour

- **Backup first.** `pg_dump --format=custom --schema=public` (plus the ledger
  schema when present) is written to `backups/supabase/<timestamp>.dump` with a
  `.sha256` and `.json` manifest. The run aborts if the dump is missing, tiny,
  or `pg_restore --list` does not show the `public` schema.
- **All-or-nothing apply.** Pending migrations run in one `--single-transaction`
  with `ON_ERROR_STOP=1`. If any statement fails, nothing is applied and the
  ledger is unchanged.
- **Drift guard.** Editing a migration that was already recorded with a
  different checksum refuses to run. Add a new migration instead.
- **Concurrency guard.** A transaction-scoped advisory lock serializes two
  operators running at once.
- **Secrets out of argv.** `SUPABASE_DB_URL` is split into libpq `PG*`
  environment variables so the password never appears in the process list;
  logs print only `user@host:port/database`.
- **Restore guard.** `restore` checks the `.sha256` sidecar and requires an
  explicit typed confirmation (or `--yes`). It drops and recreates both managed
  schemas from the backup so objects created after the snapshot are removed, then
  restores schema usage grants for the standard Supabase roles.

## Rollback

There are no down migrations. If an apply fails, the transaction already rolled
back; fix the SQL and re-run. If a change must be undone after a successful
apply:

1. Stop app traffic / writes for the affected feature.
2. Restore the pre-migration backup:
   `node scripts/db-migrate.mjs restore backups/supabase/<timestamp>.dump`
3. Or use Supabase Dashboard → Database → Backups / PITR to the pre-migration
   timestamp (recommended on production; it also covers Supabase-managed
   `auth`/`storage` schemas).

The logical dump covers only `public` and the migration ledger. Supabase-managed
schemas rely on the project's dashboard backup/PITR policy from
[`production-checklist.md`](./production-checklist.md) §1.6.

## Scope

- These migrations target a **fresh** or already-migrated Supabase project with
  the standard `auth.users` table. They are idempotent for re-apply except data
  seed rows (`plan_limits` uses upsert). Do not point this at a database that
  was never a Supabase project.
- Apply to the **development** project first (`docs/ops/billing-setup.md` §4),
  run the RLS probes and approval test, then apply to production via
  `production-checklist.md` §1.2.
