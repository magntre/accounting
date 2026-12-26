import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { digestOf } from '../../../../libs/assistant-access/src/store.ts';
import { gate } from '../../../../libs/signin/src/web/limits.ts';
import { assistantStore, mayAssist } from '../../src/assistants/store.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { addUser, type Issued } from '../../src/users/users.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const tenant = randomUUID();
const clock = { now: Date.parse('2030-01-01T00:00:00Z') };
const now = () => new Date(clock.now);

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
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name} WITH (FORCE)`), 'postgres');
});

test('a token is found by its digest, used once, and ends with its connection', async () => {
  await server.withTenant(tenant, (client) =>
    client.query("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')", [tenant]),
  );
  const operator = { database: server, tenant, by: 'operator', now: now() };
  const { user } = (await addUser(operator, { name: 'Sam', provider: 'test', minutes: 30 })) as Issued;
  const store = assistantStore(server, now, gate(4, 0, 1));
  const [grant, access, refresh] = ['grant', 'access', 'refresh'].map(digestOf) as [Buffer, Buffer, Buffer];
  const kept = { account: `${tenant}.${user}`, grant, data: { grantId: 'grant' }, expiresIn: 60 };
  await store.keep('Grant', grant, { ...kept, expiresIn: 3600 });
  await store.keep('AccessToken', access, kept);
  await store.keep('RefreshToken', refresh, { ...kept, expiresIn: 3600 });

  assert.deepEqual(await store.find('AccessToken', access), { tenant, data: kept.data, used: false });
  assert.equal(await store.find('RefreshToken', access), undefined);
  const twice = await Promise.all([store.use('RefreshToken', refresh), store.use('RefreshToken', refresh)]);
  assert.deepEqual(twice.sort(), [false, true]);
  assert.equal((await store.find('RefreshToken', refresh))!.used, true);

  clock.now += 61_000;
  assert.equal(await store.find('AccessToken', access), undefined);
  assert.equal(await store.use('AccessToken', access), false);
  await store.keep('Grant', grant, { ...kept, data: { grantId: 'grant', saved: 'again' }, expiresIn: 3600 });
  assert.equal((await store.find('Grant', grant))!.data['saved'], 'again');
  await store.keep('AccessToken', digestOf('second'), kept);
  const rows = () =>
    server.withTenant(tenant, async (client) => (await client.query('SELECT kind FROM assistant_tokens')).rowCount);
  assert.equal(await rows(), 3);
  const others = await server.withTenant(randomUUID(), (client) => client.query('SELECT 1 FROM assistant_tokens'));
  assert.equal(others.rowCount, 0);
  await assert.rejects(store.keep('AccessToken', access, { ...kept, account: user }), /not an account/);
  await assert.rejects(store.keep('AccessToken', access, { ...kept, account: `${randomUUID()}.${user}` }), /foreign key/);

  await store.remove('AccessToken', digestOf('second'));
  assert.equal(await rows(), 2);
  await store.end(grant);
  assert.equal(await rows(), 0);

  await store.keep('Grant', grant, kept);
  await assert.rejects(assistantStore(server, now, gate(0, 0, 1)).find('Grant', grant), /too many lookups/);
  clock.now += 61_000;
  assert.equal(await store.find('Grant', grant), undefined);

  assert.equal(await mayAssist(server, kept.account), true);
  for (const other of [user, `${randomUUID()}.${user}`, `${tenant}.${randomUUID()}`]) {
    assert.equal(await mayAssist(server, other), false, other);
  }
  await server.withTenant(tenant, (client) =>
    client.query('UPDATE users SET disabled_at = now() WHERE tenant_id = $1 AND id = $2', [tenant, user]),
  );
  assert.equal(await mayAssist(server, kept.account), false);
});
