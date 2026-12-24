import { describe, expect, it } from 'vitest';
import {
  buildApplyScript,
  computePending,
  findChecksumMismatches,
  listMigrations,
  parseDbUrl,
  parseMigrationFilename,
  redactUrl,
  sha256,
} from '../../scripts/db-migrate.mjs';

describe('migration filename parsing', () => {
  it('accepts a timestamped snake_case migration', () => {
    expect(parseMigrationFilename('20261209000000_accounts_foundation.sql')).toEqual({
      version: '20261209000000',
      name: 'accounts_foundation',
      file: '20261209000000_accounts_foundation.sql',
    });
  });

  it.each([
    'accounts.sql',
    '2026120900000_short.sql',
    '20261209000000-Bad.sql',
    '20261209000000_accounts_foundation.sql.bak',
  ])('rejects %s', (name) => {
    expect(parseMigrationFilename(name)).toBeNull();
  });
});

describe('pending calculation', () => {
  const files = [
    { version: '1', file: '1_first.sql', sql: 'select 1;' },
    { version: '2', file: '2_second.sql', sql: 'select 2;' },
    { version: '3', file: '3_third.sql', sql: 'select 3;' },
  ];

  it('returns unapplied migrations in order', () => {
    expect(computePending(files, new Set(['1', '3'])).map((m) => m.file)).toEqual([
      '2_second.sql',
    ]);
  });

  it('returns nothing when everything is applied', () => {
    expect(computePending(files, new Set(['1', '2', '3']))).toEqual([]);
  });

  it('rejects duplicate versions', () => {
    expect(() =>
      computePending(
        [
          { version: '1', file: 'a.sql', sql: '' },
          { version: '1', file: 'b.sql', sql: '' },
        ],
        new Set(),
      ),
    ).toThrow(/Duplicate migration version/);
  });
});

describe('checksum drift detection', () => {
  const migration = { version: '1', file: '1_a.sql', sql: 'select 1;' };

  it('accepts matching checksums and missing ones', () => {
    expect(
      findChecksumMismatches([migration], new Map([['1', sha256(migration.sql)]])),
    ).toEqual([]);
    expect(findChecksumMismatches([migration], new Map())).toEqual([]);
  });

  it('flags an applied file that was edited after apply', () => {
    expect(findChecksumMismatches([migration], new Map([['1', sha256('changed')]]))).toEqual([
      { version: '1', file: '1_a.sql' },
    ]);
  });
});

describe('connection URL handling', () => {
  it('maps a Supabase pooler URL to libpq env without keeping secrets in args', () => {
    const parsed = parseDbUrl(
      'postgresql://postgres.abc:p%40ss@aws-0-sa-east-1.pooler.supabase.com:6543/postgres?sslmode=require',
    );
    expect(parsed.env).toMatchObject({
      PGHOST: 'aws-0-sa-east-1.pooler.supabase.com',
      PGPORT: '6543',
      PGUSER: 'postgres.abc',
      PGPASSWORD: 'p@ss',
      PGDATABASE: 'postgres',
      PGSSLMODE: 'require',
    });
    expect(parsed.label).toBe(
      'postgres.abc@aws-0-sa-east-1.pooler.supabase.com:6543/postgres',
    );
  });

  it('defaults to port 5432 and database postgres', () => {
    expect(parseDbUrl('postgres://user@localhost').env).toMatchObject({
      PGPORT: '5432',
      PGDATABASE: 'postgres',
    });
  });

  it('rejects non-postgres schemes and unknown query parameters', () => {
    expect(() => parseDbUrl('https://example.com')).toThrow(/postgres/);
    expect(() => parseDbUrl('postgres://u@h/db?target_session_attrs=read-write')).toThrow(
      /Unsupported connection parameter/,
    );
  });

  it('redacts the password', () => {
    expect(redactUrl('postgresql://user:secret@host:5432/postgres')).toBe(
      'postgresql://user:***@host:5432/postgres',
    );
  });
});

describe('apply script', () => {
  it('locks, applies each migration and records the ledger in the same script', () => {
    const migration = {
      version: '20261209000000',
      name: 'accounts_foundation',
      file: '20261209000000_accounts_foundation.sql',
      sql: "create table t (id int);\n",
    };
    const script = buildApplyScript([migration]);
    expect(script).toContain('pg_advisory_xact_lock');
    expect(script.indexOf('create table t')).toBeLessThan(
      script.indexOf('insert into supabase_migrations.schema_migrations'),
    );
    expect(script).toContain(sha256(migration.sql));
    expect(script).toContain("'accounts_foundation'");
  });

  it('ships four well-formed migrations', () => {
    const migrations = listMigrations();
    expect(migrations.map((m) => m.version)).toEqual([
      '20261209000000',
      '20261209000100',
      '20261209000200',
      '20261209000300',
    ]);
  });
});
