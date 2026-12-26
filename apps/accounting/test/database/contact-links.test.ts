import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [mine, theirs] = [randomUUID(), randomUUID()];
const onePass = loadMigrations().find((migration) => migration.name.endsWith('_link_contacts.sql'))!.sql;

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

const inTenant = (tenant: string, text: string, values: unknown[] = []) =>
  server.withTenant(tenant, async (client) => (await client.query(text, values)).rows);

async function contact(tenant: string, name: string, sourceId: string | null = null): Promise<string> {
  const [row] = await inTenant(
    tenant,
    `INSERT INTO contacts (tenant_id, source_id, changed_at, name, email, country, address_lines, tax_number)
     VALUES ($1, $2, 1, $3, '', '', '{}', '') RETURNING id`,
    [tenant, sourceId, name],
  );
  return row.id;
}

async function document(tenant: string, number: string, party: string, sourceId: string | null = null): Promise<string> {
  const id = randomUUID();
  await inTenant(
    tenant,
    `INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency, source_id)
     VALUES ($1, $2, 'invoice', $3, $4, '2027-04-01', 'NZD', $5)`,
    [tenant, id, number, party, sourceId],
  );
  return id;
}

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
  for (const tenant of [mine, theirs]) await inTenant(tenant, "INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')", [tenant]);
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('a document takes a contact of its own tenant only, once and alone', async () => {
  const [own, another, foreign] = [await contact(mine, 'Own'), await contact(mine, 'Another'), await contact(theirs, 'Own')];
  const id = await document(mine, 'L-1', 'Own');
  const give = (contactId: string | null, also = '') =>
    inTenant(mine, `UPDATE documents SET contact_id = $2 ${also} WHERE tenant_id = $1 AND id = $3`, [mine, contactId, id]);
  await assert.rejects(give(foreign), /foreign key/);
  await assert.rejects(give(own, ', removed_at = now()'), /once, and nothing else/);
  await give(own);
  await assert.rejects(give(another), /only marked as removed/);
  await assert.rejects(give(null), /only marked as removed/);
  await give(another, ", source_id = 'sent-own'");
  await assert.rejects(
    inTenant(
      mine,
      `INSERT INTO bill_drafts (tenant_id, id, lines, created_at, contact_id) VALUES ($1, gen_random_uuid(), '[]', now(), $2)`,
      [mine, foreign],
    ),
    /foreign key/,
  );
  const draft = randomUUID();
  await inTenant(mine, `INSERT INTO bill_drafts (tenant_id, id, lines, created_at) VALUES ($1, $2, '[]', now())`, [mine, draft]);
  await assert.rejects(
    inTenant(mine, 'UPDATE bill_drafts SET contact_id = $3 WHERE tenant_id = $1 AND id = $2', [mine, draft, foreign]),
    /foreign key/,
  );
  await inTenant(mine, 'UPDATE bill_drafts SET discarded_at = now() WHERE tenant_id = $1 AND id = $2', [mine, draft]);
});

test('the one-time pass links what has no contact, and a second run changes nothing', async () => {
  const renamed = await contact(mine, 'New Name', 's-1');
  await contact(mine, 'Other Co');
  const sent = await document(mine, 'S-1', 'Other Co', 'sent-1');
  await inTenant(mine, "INSERT INTO sent_invoices (tenant_id, source_id) VALUES ($1, 'sent-1')", [mine]);
  await contact(mine, 'Superseded', 's-0');
  for (const [outcome, sender, day] of [['ACCEPTED', 's-0', 1], ['ACCEPTED', 's-1', 2], ['HELD', 's-0', 3]])
    await inTenant(
      mine,
      `INSERT INTO deliveries (tenant_id, source_id, body_sha256, outcome, reason, body, caller, received_at)
       VALUES ($1, 'sent-1', sha256($2), $3, '', $4, 'x', $5)`,
      [mine, `${day}`, outcome, JSON.stringify({ contact: { source_id: sender } }), `2027-04-0${day}`],
    );
  const removed = await document(mine, 'G-1', 'Gone Ltd');
  await inTenant(mine, 'UPDATE documents SET removed_at = now() WHERE tenant_id = $1 AND id = $2', [mine, removed]);
  const discarded = randomUUID();
  await inTenant(
    mine,
    `INSERT INTO bill_drafts (tenant_id, id, supplier, lines, created_at, discarded_at) VALUES ($1, $2, 'Other Co', '[]', now(), now())`,
    [mine, discarded],
  );
  await contact(mine, 'twice SPELT', 's-9');
  const byHand = await contact(mine, 'Twice Spelt');
  const spellings = [await document(mine, 'T-1', 'Twice  Spelt'), await document(mine, 'T-2', 'twice spelt')];
  const before = await document(mine, 'R-1', 'Old Name');
  const current = await document(mine, 'R-2', 'new name');
  const elsewhere = await document(theirs, 'T-1', 'Twice Spelt');
  const draft = randomUUID();
  await inTenant(mine, `INSERT INTO bill_drafts (tenant_id, id, supplier, lines, created_at) VALUES ($1, $2, 'TWICE SPELT', '[]', now())`, [
    mine,
    draft,
  ]);

  const state = async () => {
    const all = [];
    for (const tenant of [mine, theirs])
      for (const table of ['contacts', 'documents', 'bill_drafts'])
        all.push(await inTenant(tenant, `SELECT * FROM ${table} WHERE tenant_id = $1 ORDER BY id`, [tenant]));
    return all;
  };
  const run = () => connected('accounting_migrator', (client) => client.query(onePass));
  await run();
  const once = await state();
  await run();
  assert.deepEqual(await state(), once);

  const linked = async (tenant: string, table: string, id: string) =>
    (
      await inTenant(
        tenant,
        `SELECT c.id, c.name FROM ${table} d JOIN contacts c ON c.tenant_id = d.tenant_id AND c.id = d.contact_id WHERE d.id = $1`,
        [id],
      )
    )[0];
  assert.equal((await linked(mine, 'documents', sent)).id, renamed);
  const made = await linked(mine, 'documents', spellings[0]!);
  assert.equal(made.id, byHand);
  assert.deepEqual(await linked(mine, 'documents', spellings[1]!), made);
  assert.deepEqual(await linked(mine, 'bill_drafts', draft), made);
  assert.notEqual((await linked(theirs, 'documents', elsewhere)).id, made.id);
  assert.equal((await linked(mine, 'documents', before)).name, 'Old Name');
  assert.equal((await linked(mine, 'documents', current)).id, renamed);
  assert.equal(await linked(mine, 'bill_drafts', discarded), undefined);
  assert.deepEqual(await inTenant(mine, "SELECT id FROM contacts WHERE tenant_id = $1 AND name = 'Gone Ltd'", [mine]), []);
});
