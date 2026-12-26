import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { countRefused, listRefused } from '../../src/menu/refused.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const tenant = randomUUID();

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
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

const line = '0b0f6f5e-2c4a-4f0e-9a1d-7780252554';

test('only digits after the last slash of a key are its attempt, however long, and any other key stays listed', async () => {
  const listed = ['acc:bank/no-slash-1', `acc:bank/${line}00/1`, `acc:test/${line}00`];
  const retried = ['acc:bank/first/1', 'acc:opening/99999999999999999999'];
  const retries = ['acc:bank/no-slash-2', 'acc:bank/first/2', 'acc:opening/100000000000000000000'];
  const book = (key: string) =>
    server.withTenant(tenant, (client) =>
      client.query(
        `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ($1, $2, $3, $4, '2026-04-01')`,
        [tenant, randomUUID(), key.startsWith('acc:opening') ? 'opening' : 'bank', key],
      ),
    );
  await server.withTenant(tenant, (client) => client.query(`INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')`, [tenant]));
  for (const key of [...listed, ...retried, ...retries]) await book(key);
  const [theirs, posting] = [randomUUID(), randomUUID()];
  await server.withTenant(theirs, async (client) => {
    await client.query(`INSERT INTO books VALUES ($1, 'other', 'NZ', 'NZD', 'UTC')`, [theirs]);
    await client.query(
      `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ($1, $2, 'bank', 'acc:bank/theirs/1', '2026-04-01')`,
      [theirs, posting],
    );
    await client.query(`UPDATE postings SET state = 'refused', refusal = 'X' WHERE id = $1`, [posting]);
  });
  await server.withTenant(tenant, (client) =>
    client.query(`UPDATE postings SET state = 'refused', refusal = 'X' WHERE tenant_id = $1 AND external_id <> ALL($2)`, [tenant, retries]),
  );
  await server.withTenant(tenant, async (client) => {
    assert.deepEqual((await listRefused(client, tenant)).bookings.map(({ key }) => key).sort(), listed.toSorted());
    assert.equal(await countRefused(client, tenant), listed.length);
  });
});
