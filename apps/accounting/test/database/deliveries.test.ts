import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import type { Delivery } from '../../src/invoices/delivery.ts';
import { keepDelivery, type Book } from '../../src/invoices/store.ts';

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

const content = { hash: 'h-1', fields: 'f', closed: false, payments: {} };
const delivery: Delivery = {
  invoiceId: 'i-1',
  sentAt: 1_767_225_600_000_000_001n,
  contact: {
    sourceId: 'c-1',
    changedAt: 1n,
    name: 'Example Ltd',
    email: '',
    country: 'NZ',
    addressLines: [],
    taxNumber: '',
  },
  content,
};

test('deliveries of one invoice wait for each other and are booked once', async () => {
  let booked = 0;
  const book: Book = async () => {
    booked++;
    return undefined;
  };
  const keep = (change: Partial<Delivery> = {}, tenant = mine, how = book) =>
    server.withTenant(tenant, (client) =>
      keepDelivery(client, tenant, 'caller', { ...delivery, ...change }, JSON.stringify(change.content ?? content), how),
    );
  const together = await Promise.all([keep(), keep(), keep()]);
  assert.deepEqual(together.map(({ outcome }) => outcome).sort(), ['ACCEPTED', 'UNCHANGED', 'UNCHANGED']);
  assert.equal(booked, 1);

  const paid = { content: { ...content, hash: 'h-paid', payments: { first: 'd' } } };
  const wave = await Promise.all([keep(paid), keep(paid), keep(paid)]);
  assert.deepEqual(wave.map(({ outcome }) => outcome).sort(), ['ACCEPTED', 'UNCHANGED', 'UNCHANGED']);
  assert.equal(booked, 2);

  const added = { content: { ...content, hash: 'h-2', payments: { first: 'd', p: 'd' } } };
  const unknown = { outcome: 'HELD', reason: 'UNKNOWN_GATEWAY' };
  const halfway: Book = async (client) => {
    await client.query("UPDATE contacts SET name = 'Half booked'");
    return 'UNKNOWN_GATEWAY';
  };
  assert.deepEqual(await keep(added, mine, halfway), { ...unknown, repeat: false });
  assert.deepEqual(await keep(added), { ...unknown, repeat: true });
  assert.deepEqual(await keep({ sentAt: 1n, content: { ...content, hash: 'h-3' } }), { outcome: 'STALE' });
  assert.equal((await keep({}, theirs)).outcome, 'ACCEPTED');

  const rows = await server.withTenant(mine, async (client) => {
    const found = await client.query(`SELECT outcome, repeats FROM deliveries ORDER BY outcome, repeats`);
    return found.rows.map(({ outcome, repeats }) => `${outcome} ${repeats}`);
  });
  assert.deepEqual(rows, ['ACCEPTED 0', 'ACCEPTED 0', 'HELD 1', 'STALE 0', 'UNCHANGED 1', 'UNCHANGED 1']);
  const names = await server.withTenant(mine, async (client) => (await client.query('SELECT name FROM contacts')).rows);
  assert.deepEqual(names, [{ name: 'Example Ltd' }]);
});
