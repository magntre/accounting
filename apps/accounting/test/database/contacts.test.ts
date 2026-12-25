import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { keepContact, type Contact } from '../../src/invoices/contacts.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [mine, theirs] = [randomUUID(), randomUUID()];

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

test('a contact is written per tenant and source id, and an older one is not', async () => {
  const contact: Contact = {
    sourceId: 'c-1',
    changedAt: 1_767_225_600_000_000_001n,
    name: 'Example Ltd',
    email: '',
    country: 'NZ',
    addressLines: ['1 Example Street'],
    taxNumber: '',
  };
  const keep = (change: Partial<Contact>, tenant = mine) =>
    server.withTenant(tenant, (client) => keepContact(client, tenant, { ...contact, ...change }));
  assert.equal(await keep({}), 'STORED');
  assert.equal(await keep({ changedAt: contact.changedAt + 1n }), 'UNCHANGED');
  assert.equal(await keep({ name: 'Older' }), 'STALE');
  assert.equal(await keep({ changedAt: contact.changedAt + 2n, name: 'Newer' }), 'STORED');
  assert.equal(await keep({ name: 'Theirs' }, theirs), 'STORED');
  assert.equal(await keep({ changedAt: contact.changedAt + 3n, name: 'Theirs now' }, theirs), 'STORED');
  const seen = (tenant: string) =>
    server.withTenant(tenant, async (client) => (await client.query('SELECT name FROM contacts')).rows);
  assert.deepEqual(await seen(mine), [{ name: 'Newer' }]);
  assert.deepEqual(await seen(theirs), [{ name: 'Theirs now' }]);
});
