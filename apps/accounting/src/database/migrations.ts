import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import type { Client } from 'pg';

export type Migration = { name: string; sql: string; sha256: string };
export type Applied = { name: string; sha256: string };

export const migrationsDirectory = new URL('../../migrations/', import.meta.url);

export function loadMigrations(directory: URL = migrationsDirectory): Migration[] {
  return readdirSync(directory)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => {
      if (!/^\d{4}_[a-z_]+\.sql$/.test(name)) throw new Error(`a migration is not named like 0001_books.sql: ${name}`);
      const sql = readFileSync(new URL(name, directory), 'utf8');
      return { name, sql, sha256: createHash('sha256').update(sql).digest('hex') };
    });
}

export function pendingMigrations(files: Migration[], applied: Applied[]): Migration[] {
  for (const { name, sha256 } of applied) {
    const file = files.find((migration) => migration.name === name);
    if (!file) throw new Error(`the database has a migration this release does not: ${name}`);
    if (file.sha256 !== sha256) throw new Error(`an applied migration has changed: ${name}`);
  }
  const pending = files.filter((file) => !applied.some(({ name }) => name === file.name));
  const late = pending.find((file) => applied.some(({ name }) => name > file.name));
  if (late) throw new Error(`a new migration is numbered before an applied one: ${late.name}`);
  return pending;
}

export async function migrate(
  client: Client,
  files: Migration[],
  done: (name: string) => void = () => {},
): Promise<string[]> {
  const { rows: roles } = await client.query(
    'SELECT rolsuper OR rolbypassrls AS too_much FROM pg_roles WHERE rolname = current_user',
  );
  if (roles[0].too_much) throw new Error('migrate must not run as a superuser or a role with BYPASSRLS');
  await client.query("SET lock_timeout = '5s'; SET statement_timeout = '1h'");
  const { rows: lock } = await client.query(
    "SELECT pg_try_advisory_lock(hashtext('magntre.accounting.migrate')) AS taken",
  );
  if (!lock[0].taken) throw new Error('another migrate is running on this database');
  await client.query(
    'CREATE TABLE IF NOT EXISTS public.schema_migrations (name text PRIMARY KEY, sha256 text NOT NULL, ' +
      'applied_at timestamptz NOT NULL DEFAULT now()); GRANT SELECT ON public.schema_migrations TO accounting_server',
  );
  const { rows } = await client.query<Applied>('SELECT name, sha256 FROM public.schema_migrations');
  const pending = pendingMigrations(files, rows);
  for (const { name, sql, sha256 } of pending) {
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query('INSERT INTO public.schema_migrations (name, sha256) VALUES ($1, $2)', [name, sha256]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw new Error(`${name}: ${(error as Error).message}`, { cause: error });
    }
    done(name);
  }
  return pending.map(({ name }) => name);
}
