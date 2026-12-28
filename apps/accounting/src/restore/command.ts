import pg from 'pg';
import { exit, refuse, type Output, type Values } from '../command.ts';
import { isTenant } from '../database/database.ts';
import { loadMigrations } from '../database/migrations.ts';
import { connect, logged } from '../ledger.ts';
import { refused } from '../refusal.ts';
import { expectedHere } from '../reports/everything.ts';
import { connectionTimeout, databaseSettings, type Env } from '../settings.ts';
import { openArchive } from './archive.ts';
import { restoreBooks } from './restore.ts';

export function otherRelease(written: string | undefined, running: string | undefined): string | undefined {
  if (!written || !running || written === running) return undefined;
  return `the export was written by commit ${written}, and this is commit ${running}`;
}

export async function runRestore(values: Values, env: Env, output: Output): Promise<number> {
  const { tenant, from, by } = values;
  if (!isTenant(tenant!)) return refuse(refused({ code: 'tenant', message: 'the tenant is not a tenant id' }), output);
  const settings = databaseSettings(env, 'ACCOUNTING_MIGRATOR_DATABASE');
  const ledger = values['dry-run'] ? undefined : connect(env);
  const client = new pg.Client({ ...settings, connectionTimeoutMillis: connectionTimeout });
  try {
    await client.connect();
    const expected = await expectedHere(client);
    if (expected.migration !== loadMigrations().at(-1)!.name) {
      return refuse(refused({ code: 'not_migrated', message: 'the database is not at this release: run migrate first' }), output);
    }
    const archive = await openArchive(from!, expected);
    if ('refused' in archive) return refuse(archive, output);
    try {
      const other = otherRelease(archive.commit, env.ACCOUNTING_COMMIT);
      if (other) output.say(other);
      output.warn('until the restore ends, bookings of other books on this server can be refused for a moment: restore when nobody is booking');
      const calls = ledger && logged(ledger, 'command=books-restore', (line) => line.endsWith('status=OK') || output.warn(line));
      return await restoreBooks({ client, archive, ledger: calls, tenant: tenant!, operator: by ?? 'operator', at: new Date() }, output);
    } finally {
      await archive.close();
    }
  } finally {
    ledger?.close();
    await client.end().catch(() => {});
  }
}
