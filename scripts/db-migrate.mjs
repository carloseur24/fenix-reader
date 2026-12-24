#!/usr/bin/env node
// Safe runner for supabase/migrations: verify a fresh pg_dump backup before
// applying pending migrations in filename order inside one transaction.
//
// Connection comes from SUPABASE_DB_URL (server-side only, never PUBLIC_*).
// Needs psql, pg_dump and pg_restore on PATH (or Docker; not required here).

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS_DIR = path.join(ROOT, 'supabase', 'migrations');
const BACKUP_DIR = path.join(ROOT, 'backups', 'supabase');
const LEDGER = 'supabase_migrations.schema_migrations';
const LOCK_KEY = 'do $$ begin perform pg_advisory_xact_lock(1364471, 1); end $$;';
const MIGRATION_FILE = /^(\d{14})_([a-z0-9_]+)\.sql$/;
const ALLOWED_SSL_PARAMS = new Set(['sslmode', 'sslrootcert', 'options', 'application_name']);

export function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

export function parseMigrationFilename(name) {
  const match = MIGRATION_FILE.exec(name);
  if (!match) return null;
  return { version: match[1], name: match[2], file: name };
}

export function listMigrations(dir = MIGRATIONS_DIR) {
  const entries = readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .sort();
  return entries.map((file) => {
    const parsed = parseMigrationFilename(file);
    if (!parsed) {
      throw new Error(
        `Unexpected migration filename "${file}". Expected YYYYMMDDHHMMSS_snake_case.sql.`,
      );
    }
    return { ...parsed, path: path.join(dir, file), sql: readFileSync(path.join(dir, file), 'utf8') };
  });
}

export function computePending(migrations, applied) {
  const seen = new Set();
  const pending = [];
  for (const migration of migrations) {
    if (seen.has(migration.version)) {
      throw new Error(`Duplicate migration version ${migration.version}`);
    }
    seen.add(migration.version);
    if (!applied.has(migration.version)) pending.push(migration);
  }
  return pending;
}

export function findChecksumMismatches(migrations, appliedChecksums) {
  const mismatches = [];
  for (const migration of migrations) {
    const recorded = appliedChecksums.get(migration.version);
    if (recorded && recorded !== sha256(migration.sql)) {
      mismatches.push({ version: migration.version, file: migration.file });
    }
  }
  return mismatches;
}

export function parseDbUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('SUPABASE_DB_URL is not a valid URL.');
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error('SUPABASE_DB_URL must start with postgres:// or postgresql://.');
  }
  if (!url.hostname) throw new Error('SUPABASE_DB_URL has no host.');
  const database = decodeURIComponent(url.pathname.replace(/^\//, '')) || 'postgres';
  const env = {
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username),
    PGDATABASE: database,
    PGCONNECT_TIMEOUT: process.env.PGCONNECT_TIMEOUT ?? '15',
  };
  if (url.password) env.PGPASSWORD = decodeURIComponent(url.password);
  for (const [key, value] of url.searchParams) {
    if (!ALLOWED_SSL_PARAMS.has(key)) {
      throw new Error(`Unsupported connection parameter "${key}" in SUPABASE_DB_URL.`);
    }
    if (key === 'sslmode') env.PGSSLMODE = value;
    if (key === 'sslrootcert') env.PGSSLROOTCERT = value;
    if (key === 'options') env.PGOPTIONS = value;
    if (key === 'application_name') env.PGAPPNAME = value;
  }
  return {
    env,
    label: `${env.PGUSER}@${env.PGHOST}:${env.PGPORT}/${env.PGDATABASE}`,
  };
}

export function redactUrl(raw) {
  try {
    const url = new URL(raw);
    if (url.password) url.password = '***';
    return url.toString();
  } catch {
    return '<invalid SUPABASE_DB_URL>';
  }
}

function sqlLiteral(value) {
  return `'${value.replaceAll("'", "''")}'`;
}

export function buildApplyScript(pending) {
  const lines = [
    LOCK_KEY,
    'create schema if not exists supabase_migrations;',
    `create table if not exists ${LEDGER} (
  version text not null primary key,
  statements text[],
  name text,
  checksum text
);`,
    `alter table ${LEDGER} add column if not exists checksum text;`,
  ];
  for (const migration of pending) {
    lines.push(
      `-- migration ${migration.file}`,
      migration.sql.trimEnd(),
      `insert into ${LEDGER} (version, statements, name, checksum)`,
      `values (${sqlLiteral(migration.version)}, null, ${sqlLiteral(migration.name)}, ${sqlLiteral(sha256(migration.sql))})`,
      'on conflict (version) do nothing;',
    );
  }
  return `${lines.join('\n')}\n`;
}

function requireDbUrl() {
  const raw = process.env.SUPABASE_DB_URL?.trim();
  if (!raw) {
    throw new Error(
      'SUPABASE_DB_URL is not set. Export the direct/pooler Postgres connection string ' +
        '(server-side only) and run again, e.g.\n' +
        '  export SUPABASE_DB_URL="postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=require"',
    );
  }
  return { raw, ...parseDbUrl(raw) };
}

function run(bin, args, { input, env, allowFailure = false } = {}) {
  const result = spawnSync(bin, args, {
    encoding: 'utf8',
    input,
    env: { ...process.env, ...env },
    maxBuffer: 128 * 1024 * 1024,
  });
  if (result.error) {
    throw new Error(`Failed to run ${bin}: ${result.error.message}`);
  }
  if (result.status !== 0 && !allowFailure) {
    const detail = (result.stderr || result.stdout || '').trim();
    throw new Error(`${bin} failed (exit ${result.status})${detail ? `:\n${detail}` : ''}`);
  }
  return result;
}

function psql(db, sql, options = {}) {
  return run('psql', ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    env: db.env,
    ...options,
  });
}

function ledgerExists(db) {
  return (
    psql(db, `select to_regclass(${sqlLiteral(LEDGER)}) is not null`).stdout.trim() === 't'
  );
}

function readLedger(db) {
  if (!ledgerExists(db)) return { applied: new Set(), checksums: new Map() };
  const exists = psql(
    db,
    `select exists (
       select 1 from information_schema.columns
       where table_schema = 'supabase_migrations'
         and table_name = 'schema_migrations'
         and column_name = 'checksum'
     )`,
  ).stdout.trim();
  const checksumExpr = exists === 't' ? 'coalesce(checksum, \'\')' : '\'\'';
  const out = psql(
    db,
    `select version || E'\\t' || ${checksumExpr} from ${LEDGER} order by version`,
  ).stdout;
  const applied = new Set();
  const checksums = new Map();
  for (const line of out.split('\n')) {
    if (!line) continue;
    const [version, checksum] = line.split('\t');
    applied.add(version);
    if (checksum) checksums.set(version, checksum);
  }
  return { applied, checksums };
}

function backup(db) {
  mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replaceAll(/[:.]/g, '-');
  const file = path.join(BACKUP_DIR, `${stamp}.dump`);
  if (existsSync(file)) throw new Error(`Backup already exists: ${file}`);

  // Back up the app's public schema plus the migration ledger if present.
  // Supabase-managed schemas (auth, storage, ...) are owned by Supabase and
  // covered by the dashboard backup/PITR policy.
  const args = [
    '--format=custom',
    '--compress=6',
    '--no-owner',
    '--no-privileges',
    '--schema=public',
  ];
  if (ledgerExists(db)) args.push('--schema=supabase_migrations');
  args.push('--file', file);
  run('pg_dump', args, { env: db.env });

  if (!existsSync(file) || readFileSync(file).length < 1024) {
    throw new Error(`Backup ${file} is missing or suspiciously small; aborting.`);
  }
  const listing = run('pg_restore', ['--list', file]).stdout;
  if (!/public/.test(listing)) {
    throw new Error(`Backup ${file} does not list the public schema; aborting.`);
  }
  const bytes = readFileSync(file);
  const digest = sha256(bytes);
  writeFileSync(`${file}.sha256`, `${digest}  ${path.basename(file)}\n`);
  writeFileSync(
    `${file}.json`,
    `${JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        file: path.basename(file),
        bytes: bytes.length,
        sha256: digest,
        target: db.label,
        sourceUrl: redactUrl(db.raw),
      },
      null,
      2,
    )}\n`,
  );
  return { file, sha256: digest, bytes: bytes.length };
}

async function confirm(question, expected) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question(question)).trim();
    if (answer !== expected) throw new Error('Confirmation did not match; nothing was changed.');
  } finally {
    rl.close();
  }
}

function printPlan(db, migrations, applied, pending) {
  console.log(`Target:  ${db.label}`);
  console.log(`Ledger:  ${LEDGER} (${applied.size} applied)`);
  console.log(`Pending: ${pending.length} of ${migrations.length}`);
  for (const migration of pending) console.log(`  - ${migration.file}`);
}

async function commandStatus(db, migrations) {
  const { applied } = readLedger(db);
  const pending = computePending(migrations, applied);
  printPlan(db, migrations, applied, pending);
}

async function commandBackup(db) {
  console.log(`Backing up ${db.label} ...`);
  const result = backup(db);
  console.log(`Backup:   ${result.file}`);
  console.log(`Size:     ${result.bytes} bytes`);
  console.log(`SHA-256:  ${result.sha256}`);
}

async function commandApply(db, migrations, flags) {
  const { applied, checksums } = readLedger(db);
  const mismatches = findChecksumMismatches(migrations, checksums);
  if (mismatches.length > 0) {
    const list = mismatches.map((m) => `  - ${m.file}`).join('\n');
    throw new Error(
      `Applied migration file(s) changed since they were recorded:\n${list}\n` +
        'Restore the original text or add a new migration; refusing to continue.',
    );
  }
  const pending = computePending(migrations, applied);
  printPlan(db, migrations, applied, pending);
  if (pending.length === 0) {
    console.log('Nothing to apply.');
    return;
  }
  if (flags.has('--dry-run')) {
    console.log('Dry run: no backup taken, no migration applied.');
    return;
  }
  if (!flags.has('--yes')) {
    await confirm(`Type "migrate" to back up and apply ${pending.length} migration(s): `, 'migrate');
  }

  console.log('\nStep 1/2: backing up before any change ...');
  const saved = backup(db);
  console.log(`Backup:   ${saved.file}`);
  console.log(`SHA-256:  ${saved.sha256}`);

  console.log('\nStep 2/2: applying migrations (single transaction) ...');
  const script = buildApplyScript(pending);
  const result = run(
    'psql',
    ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '--single-transaction'],
    { env: db.env, input: script },
  );
  if (result.stdout.trim()) console.log(result.stdout.trim());

  const after = readLedger(db);
  const remaining = computePending(migrations, after.applied);
  if (remaining.length > 0) {
    throw new Error(
      `Migration transaction ended but ${remaining.length} migration(s) are still unrecorded: ` +
        remaining.map((m) => m.file).join(', '),
    );
  }
  console.log(`Applied ${pending.length} migration(s). Backup kept at ${saved.file}`);
}

async function commandRestore(db, file, flags) {
  const target = path.resolve(process.cwd(), file);
  if (!existsSync(target)) throw new Error(`Backup file not found: ${target}`);
  const sidecar = `${target}.sha256`;
  if (existsSync(sidecar)) {
    const expected = readFileSync(sidecar, 'utf8').trim().split(/\s+/)[0];
    const actual = sha256(readFileSync(target));
    if (expected !== actual) {
      throw new Error(`Backup checksum mismatch for ${target}; refusing to restore.`);
    }
  }
  console.log(`Restore target: ${db.label}`);
  console.log(`Backup file:    ${target}`);
  console.log(
    'This drops and recreates the public + migration-ledger schemas from the backup. ' +
      'Rows written after the backup are lost; Supabase auth/storage are not in this dump.',
  );
  if (!flags.has('--yes')) {
    await confirm('Type "restore" to continue: ', 'restore');
  }
  // Wipe both managed schemas so tables created after the backup disappear
  // too (pg_restore --clean only drops objects present in the archive). The
  // dump recreates the schemas; usage grants are restored below.
  psql(
    db,
    'drop schema if exists public cascade; drop schema if exists supabase_migrations cascade;',
  );
  run(
    'pg_restore',
    [
      '--no-owner',
      '--no-privileges',
      '--exit-on-error',
      '--single-transaction',
      '--dbname',
      db.env.PGDATABASE,
      target,
    ],
    { env: db.env },
  );
  psql(
    db,
    `do $$
     declare role_name text;
     begin
       foreach role_name in array array['postgres', 'anon', 'authenticated', 'service_role'] loop
         if exists (select 1 from pg_roles where rolname = role_name) then
           execute format('grant usage on schema public to %I', role_name);
         end if;
       end loop;
     end $$;`,
  );
  console.log('Restore complete.');
}

function usage() {
  console.log(`Usage: node scripts/db-migrate.mjs <command> [options]

Commands:
  status              Show applied and pending migrations (read-only)
  backup              Take a verified pg_dump backup only
  apply [--dry-run]   Back up, then apply pending migrations in one transaction
  restore <file>      Restore a backup from backups/supabase/ (destructive)

Options:
  --yes               Skip the interactive confirmation (required for CI/cron)

Environment:
  SUPABASE_DB_URL     Postgres connection string (direct or session pooler).
                      Server-side secret; never put it in a PUBLIC_* variable.

Artifacts:
  backups/supabase/<timestamp>.dump  (+ .sha256 and .json manifest, gitignored)`);
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === '--help' || command === '-h') {
    usage();
    return;
  }
  if (!['status', 'backup', 'apply', 'restore'].includes(command)) {
    usage();
    throw new Error(`Unknown command "${command}".`);
  }
  const flags = new Set(rest.filter((arg) => arg.startsWith('--')));
  const positional = rest.filter((arg) => !arg.startsWith('--'));
  if (command !== 'restore' && positional.length > 0) {
    throw new Error(`Unexpected argument "${positional[0]}".`);
  }
  if (command === 'restore' && positional.length !== 1) {
    throw new Error('restore needs exactly one backup file path.');
  }
  const db = requireDbUrl();
  const migrations = listMigrations();

  if (command === 'status') return commandStatus(db, migrations);
  if (command === 'backup') return commandBackup(db);
  if (command === 'apply') return commandApply(db, migrations, flags);
  return commandRestore(db, positional[0], flags);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`\nERROR: ${error.message}`);
    process.exit(1);
  });
}
