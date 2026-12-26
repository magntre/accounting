import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { savedLayout, saveLayout } from '../../src/summary/layout.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [mine, theirs, ann, bo] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];

let server: Database;

async function connected(user: string, work: (client: pg.Client) => Promise<unknown>, database = name) {
  const client = new pg.Client(at(user, database));
  await client.connect();
  try {
    await work(client);
  } finally {
    await client.end();
  }
}

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', async (client) => migrate(client, await loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
  for (const [tenant, users] of [[mine, [ann, bo]], [theirs, [ann]]] as const)
    await server.withTenant(tenant, async (client) => {
      await client.query("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')", [tenant]);
      for (const user of users) await client.query("INSERT INTO users (tenant_id, id, name) VALUES ($1, $2, 'Olive')", [tenant, user]);
    });
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('a page is kept for one person in one set of books, and the server may replace it', async () => {
  const first = [{ id: 'money-owed', column: 2 as const, hidden: false }];
  const second = [{ id: 'money-owing', column: 1 as const, hidden: true }, ...first];
  assert.deepEqual(await savedLayout(server, mine, ann), { widgets: null });
  assert.deepEqual(await saveLayout(server, mine, ann, first), { widgets: first });
  await saveLayout(server, mine, ann, second);
  assert.deepEqual(await savedLayout(server, mine, ann), { widgets: second });
  assert.deepEqual(await savedLayout(server, mine, bo), { widgets: null });
  assert.deepEqual(await savedLayout(server, theirs, ann), { widgets: null });
  const seen = await server.withTenant(theirs, (client) => client.query('SELECT 1 FROM summary_layouts'));
  assert.equal(seen.rowCount, 0);
  await assert.rejects(
    server.withTenant(theirs, (client) => client.query("INSERT INTO summary_layouts VALUES ($1, $2, '[]')", [mine, bo])),
    /row-level security/,
  );
  assert.deepEqual(await saveLayout(server, mine, ann, []), { widgets: null });
  assert.deepEqual(await savedLayout(server, mine, ann), { widgets: null });
});
