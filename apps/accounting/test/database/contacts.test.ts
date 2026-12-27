import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { contactFromName, keepContact, type Contact } from '../../src/invoices/contacts.ts';
import { openOfContact } from '../../src/reports/owed.ts';
import { documentList } from '../../src/documents/pages.ts';
import { addContact, changeContact, findContact, listContacts, readDetails, type By } from '../../src/invoices/directory.ts';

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

test('a contact is added once by name, found with its open documents, and changed from what was read', async () => {
  const tenant = randomUUID();
  await server.withTenant(tenant, (client) => client.query("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')", [tenant]));
  const by: By = { by: { operator: 'Olive' }, now: new Date('2027-04-02T00:00:00Z') };
  const details = (name: string) => readDetails({ name }) as Exclude<ReturnType<typeof readDetails>, { refused: unknown }>;
  const made = (await addContact(server, tenant, details('Sample Supplies'), by)) as { id: string };
  const again = await addContact(server, tenant, details('sample  SUPPLIES'), by);
  assert.ok('refused' in again && again.refused[0]!.value === made.id);
  await addContact(server, tenant, details('another'), by);

  const atOnce = await Promise.all([1, 2].map(() => server.withTenant(tenant, (client) => contactFromName(client, tenant, 'Both At Once', by.now))));
  assert.equal(atOnce[0], atOnce[1]);
  const twice = await Promise.all([1, 2].map(() => addContact(server, tenant, details('Twice'), by)));
  assert.deepEqual(twice.map((result) => 'refused' in result).sort(), [false, true]);

  const first = await listContacts(server, tenant, {}, 3);
  assert.deepEqual(first.contacts.map((contact) => contact.name), ['another', 'Both At Once', 'Sample Supplies']);
  const second = await listContacts(server, tenant, { after: first.next! }, 3);
  assert.deepEqual([second.contacts.map((contact) => contact.name), second.next], [['Twice'], null]);
  assert.deepEqual((await listContacts(server, tenant, { search: 'SUPP' })).contacts.map((contact) => contact.id), [made.id]);
  assert.deepEqual((await listContacts(server, randomUUID(), {})).contacts, []);

  const bill = randomUUID();
  const [account, other, removed, sale, settled] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await server.withTenant(tenant, async (client) => {
    await client.query("INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, $2, '400', 'x', 'expense')", [tenant, account]);
    await client.query(
      "INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency) VALUES ($1, $2, 'bill', 'B-1', 'SAMPLE supplies', '2027-04-01', 'NZD')",
      [tenant, bill],
    );
    await client.query(
      "INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross) VALUES ($1, $2, 1, $3, 10000, 1500, 11500)",
      [tenant, bill, account],
    );
    for (const [id, number, party] of [[other, 'B-2', 'another'], [removed, 'B-3', 'Sample Supplies'], [sale, 'I-1', 'Sample Supplies'], [settled, 'B-4', 'Sample Supplies']]) {
      await client.query(
        "INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency, removed_at) VALUES ($1, $2, $6, $3, $4, $7, 'NZD', $5)",
        [tenant, id, number, party, id === removed ? by.now : null, id === sale ? 'invoice' : 'bill', id === settled ? '2027-04-02' : '2027-04-01'],
      );
      if (id === settled) continue;
      await client.query(
        "INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross) VALUES ($1, $2, 1, $3, 10000, 1500, 11500)",
        [tenant, id, account],
      );
    }
    await client.query("UPDATE documents SET contact_id = $2 WHERE tenant_id = $1 AND party <> 'another'", [tenant, made.id]);
    const newest = await client.query(openOfContact, [tenant, '9999-12-31', made.id, 1]);
    assert.deepEqual(newest.rows.map((row) => row.id), [[bill, sale].sort()[1]]);
  });
  const found = (await findContact(server, tenant, made.id))!;
  assert.deepEqual([found.sales.map((row) => row.id), found.purchases.map((row) => [row.id, row.owing.amount])], [[sale], [[bill, '11500']]]);
  const capped = (await findContact(server, tenant, made.id, 1))!;
  assert.deepEqual([capped.sales.length + capped.purchases.length, capped.more, found.more], [1, true, false]);
  assert.equal(await findContact(server, randomUUID(), made.id), undefined);

  const change = { seen: found.changedAt, details: { ...details('Sample Supplies'), email: 'accounts@example.com' } };
  assert.deepEqual(await changeContact(server, tenant, made.id, change, by), { id: made.id });
  assert.deepEqual(await changeContact(server, tenant, made.id, change, by), { id: made.id });
  const stale = await changeContact(server, tenant, made.id, { seen: found.changedAt, details: details('Third') }, by);
  assert.ok('refused' in stale && stale.refused[0]!.code === 'contact_changed');

  const changed = (await findContact(server, tenant, made.id))!;
  assert.ok(BigInt(changed.changedAt) > BigInt(found.changedAt));
  assert.equal(changed.email, 'accounts@example.com');
  const refusal = async (of: string, id: string, name: string) => {
    const result = await changeContact(server, of, id, { seen: changed.changedAt, details: details(name) }, by);
    return 'refused' in result ? result.refused[0]!.code : 'accepted';
  };
  assert.equal(await refusal(tenant, made.id, 'ANOTHER'), 'contact_exists');
  assert.equal(await refusal(randomUUID(), made.id, 'Third'), 'no_contact');
  await server.withTenant(tenant, (client) => keepContact(client, tenant, { sourceId: 'c-9', changedAt: 1n, ...details('From elsewhere') }));
  const sent = (await listContacts(server, tenant, { search: 'elsewhere' })).contacts[0]!;
  assert.equal(await refusal(tenant, sent.id, 'Third'), 'from_sender');

  const seen = { seen: changed.changedAt, details: details('Renamed Goods') };
  assert.deepEqual(await changeContact(server, tenant, made.id, seen, by), { id: made.id });
  const searched = await documentList(server, tenant, 'bill', { search: 'renamed   g' });
  assert.deepEqual(searched.documents.map((row) => row.id), [bill]);
  assert.deepEqual((await listContacts(server, tenant, { search: 'renamed   goods' })).contacts.map((contact) => contact.id), [made.id]);
  await server.withTenant(tenant, (client) => client.query("UPDATE contacts SET name = 'Renamed  Goods' WHERE tenant_id = $1 AND id = $2", [tenant, made.id]));
  assert.deepEqual((await documentList(server, tenant, 'bill', { search: 'renamed g' })).documents.map((row) => row.id), [bill]);
});
