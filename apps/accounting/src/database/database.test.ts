import assert from 'node:assert/strict';
import test from 'node:test';
import type { Pool } from 'pg';
import { Database } from './database.ts';

const tenant = '6f1c2b9a-0d3e-4f5a-8b7c-1a2b3c4d5e6f';

function pool(commit = 'COMMIT', failing = '') {
  const statements: string[] = [];
  const released: boolean[] = [];
  const bound: unknown[] = [];
  const client = {
    query: async (text: string, values: unknown[] = []) => {
      statements.push(text);
      bound.push(...values);
      if (failing && text.startsWith(failing)) throw new Error(`${failing} failed`);
      return { command: text === 'COMMIT' ? commit : text };
    },
    release: (broken: boolean) => released.push(broken),
  };
  return { database: new Database({ connect: async () => client } as unknown as Pool), statements, released, bound };
}

test('only a lowercase tenant id that is not zero is taken', async () => {
  const { database, statements } = pool();
  for (const other of ['', 'x', tenant.toUpperCase(), '00000000-0000-0000-0000-000000000000', `${tenant} `]) {
    await assert.rejects(database.withTenant(other, async () => 1), /not a tenant id/);
  }
  assert.deepEqual(statements, []);
});

test('a commit that the server turned into a rollback is an error', async () => {
  const { database } = pool('ROLLBACK');
  await assert.rejects(database.withTenant(tenant, async () => 1), /rolled back/);
});

test('a connection that cannot roll back is thrown away', async () => {
  const { database, released } = pool('COMMIT', 'ROLLBACK');
  await assert.rejects(database.withTenant(tenant, async () => Promise.reject(new Error('work failed'))), /work failed/);
  assert.deepEqual(released, [true]);
});

test('the tenant is set inside the transaction, before the work, and the connection is kept', async () => {
  const { database, statements, released, bound } = pool();
  await database.withTenant(tenant, async (client) => client.query('work'));
  assert.equal(statements[0], 'BEGIN');
  assert.match(statements[1], /statement_timeout/);
  assert.match(statements[2], /set_config\(\$1, \$2, true\)/);
  assert.deepEqual(bound, ['app.tenant_id', tenant]);
  assert.deepEqual(statements.slice(3), ['work', 'COMMIT']);
  assert.deepEqual(released, [false]);
});
