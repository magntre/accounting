import assert from 'node:assert/strict';
import test from 'node:test';
import type { Client } from 'pg';
import { migrate, pendingMigrations } from './migrations.ts';

const file = (name: string) => ({ name, sql: '', sha256: 'a' });

test('a new migration may not be numbered before an applied one', () => {
  const files = [file('0001_a.sql'), file('0002_b.sql'), file('0003_c.sql')];
  assert.deepEqual(pendingMigrations(files, [files[0]]), [files[1], files[2]]);
  assert.throws(() => pendingMigrations(files, [files[0], files[2]]), /before an applied one: 0002_b.sql/);
});

test('each plugin takes its own lock and lets its own server role read the history', async () => {
  const asked: [string, unknown[]?][] = [];
  const client = {
    escapeIdentifier: (name: string) => `"${name}"`,
    query: async (text: string, values?: unknown[]) => {
      asked.push([text, values]);
      return { rows: text.includes('rolsuper') ? [{}] : text.includes('lock(') ? [{ taken: true }] : [] };
    },
  } as unknown as Client;
  await migrate(client, [], { lock: 'magntre.invented.migrate', server: 'invented_server' });
  assert.deepEqual(asked.find(([text]) => text.includes('lock('))?.[1], ['magntre.invented.migrate']);
  assert.ok(asked.some(([text]) => text.endsWith('GRANT SELECT ON public.schema_migrations TO "invented_server"')));
});
