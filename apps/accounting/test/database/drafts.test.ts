import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { addFile, attachFile, linkedFiles } from '../../src/files/store.ts';
import { changeDraft, createDraft, discardDraft, findDraft, listDrafts, readFields } from '../../src/documents/drafts.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [mine, theirs] = [randomUUID(), randomUUID()];
const context = { by: { operator: 'Olive' }, now: new Date('2027-04-02T00:00:00Z') };
const typed = readFields({
  supplier: 'Example Supplier',
  date: '2027-04-01',
  currency: 'NZD',
  lines: [{ account: '400', amount: '11500', taxCode: 'standard_purchase', tax: '1500' }],
})!;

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
  for (const tenant of [mine, theirs])
    await server.withTenant(tenant, (client) => client.query("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')", [tenant]));
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('a draft is made once, changed from the revision read, and gone once discarded', async () => {
  const id = randomUUID();
  const made = { draft: { id, revision: 1, ...typed } };
  assert.deepEqual(await createDraft(server, mine, id, typed, context), made);
  assert.deepEqual(await createDraft(server, mine, id, typed, context), made);
  assert.deepEqual(await createDraft(server, mine, id, { ...typed, number: 'B-1' }, context), { refused: 'changed' });

  const numbered = { ...typed, number: 'B-1' };
  const changed = { draft: { id, revision: 2, ...numbered } };
  assert.deepEqual(await changeDraft(server, mine, id, 1, numbered, context), changed);
  assert.deepEqual(await changeDraft(server, mine, id, 1, numbered, context), changed);
  assert.deepEqual(await changeDraft(server, mine, id, 1, typed, context), { refused: 'changed' });
  assert.deepEqual(await findDraft(server, mine, id), changed.draft);

  assert.equal(await findDraft(server, theirs, id), undefined);
  assert.deepEqual(await changeDraft(server, theirs, id, 2, typed, context), { refused: 'unknown' });
  assert.equal(await discardDraft(server, theirs, id, context), false);

  assert.equal(await discardDraft(server, mine, id, context), true);
  assert.equal(await discardDraft(server, mine, id, context), false);
  assert.equal(await findDraft(server, mine, id), undefined);
  assert.deepEqual(await createDraft(server, mine, id, numbered, context), { refused: 'changed' });
  assert.deepEqual(await changeDraft(server, mine, id, 2, typed, context), { refused: 'unknown' });
  for (const sql of ['UPDATE bill_drafts SET discarded_at = NULL', 'DELETE FROM bill_drafts'])
    await assert.rejects(connected('accounting_migrator', async (client) => {
      await client.query(`SELECT set_config('app.tenant_id', '${mine}', false)`);
      await client.query(sql);
    }), { code: 'P0001' });
});

test('a draft takes the contact of its supplier name, of its own tenant only', async () => {
  const contact = randomUUID();
  await server.withTenant(mine, (client) =>
    client.query(
      `INSERT INTO contacts (tenant_id, id, changed_at, name, email, country, address_lines, tax_number)
       VALUES ($1, $2, 1, 'EXAMPLE  supplier', '', '', '{}', '')`,
      [mine, contact],
    ),
  );
  const [id, other] = [randomUUID(), randomUUID()];
  const linked = (tenant: string, draft: string) =>
    server.withTenant(tenant, async (client) =>
      (await client.query('SELECT contact_id FROM bill_drafts WHERE id = $1', [draft])).rows[0]!.contact_id,
    );
  await createDraft(server, mine, id, typed, context);
  await createDraft(server, theirs, other, typed, context);
  assert.deepEqual([await linked(mine, id), await linked(theirs, other)], [contact, null]);
  await changeDraft(server, mine, id, 1, { ...typed, supplier: 'Nobody Known' }, context);
  assert.equal(await linked(mine, id), null);
  await changeDraft(server, mine, id, 2, typed, context);
  assert.equal(await linked(mine, id), contact);
  await discardDraft(server, mine, id, context);
  await discardDraft(server, theirs, other, context);
});

test('a file is attached to a draft, and no more once it is discarded', async () => {
  const id = randomUUID();
  await createDraft(server, mine, id, typed, context);
  const added = await addFile(server, mine, { name: 'bill.pdf', content: Buffer.from('%PDF-1.7\nan example bill') }, 100, context);
  assert.ok('id' in added);
  const draft = { kind: 'draft', id } as const;
  assert.deepEqual(await attachFile(server, mine, added.id, draft, context), { changed: true });
  assert.deepEqual((await linkedFiles(server, mine, draft))!.map((file) => file.id), [added.id]);
  assert.equal(await linkedFiles(server, theirs, draft), undefined);
  assert.deepEqual(await attachFile(server, theirs, added.id, draft, context), { refused: 'unknown_file' });
  const other = await addFile(server, theirs, { name: 'bill.pdf', content: Buffer.from('%PDF-1.7\nanother bill') }, 100, context);
  assert.ok('id' in other);
  assert.deepEqual(await attachFile(server, theirs, other.id, draft, context), { refused: 'unknown_target' });
  await discardDraft(server, mine, id, context);
  assert.equal(await linkedFiles(server, mine, draft), undefined);
  assert.deepEqual(await attachFile(server, mine, added.id, draft, context), { refused: 'unknown_target' });
});

test('the newest drafts come first, a hundred at a time', async () => {
  const ids = Array.from({ length: 101 }, () => randomUUID());
  for (const [index, id] of ids.entries())
    await createDraft(server, theirs, id, typed, { ...context, now: new Date(context.now.getTime() + index) });
  const first = await listDrafts(server, theirs);
  assert.equal(first.drafts.length, 100);
  assert.equal(first.drafts[0]!.id, ids[100]);
  const rest = await listDrafts(server, theirs, first.next!);
  assert.deepEqual(rest.drafts.map(({ id }) => id), [ids[0]]);
  assert.equal(rest.next, null);
  assert.deepEqual(await listDrafts(server, mine, first.next!), { drafts: [], next: null });
});
