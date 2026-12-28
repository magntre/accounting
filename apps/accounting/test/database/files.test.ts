import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { inflateRawSync } from 'node:zlib';
import pg from 'pg';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { documentDetail } from '../../src/documents/pages.ts';
import { changeDraft, createDraft } from '../../src/documents/drafts.ts';
import { addFile, attachFile, detachFile, findFile, linkedFiles, type Target, useReceipt, keepReceipt, waitingReceipts } from '../../src/files/store.ts';
import { snapshot } from '../../src/reports/everything.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [mine, theirs, bankLine, removedLine, document, journal] = Array.from({ length: 6 }, () => randomUUID());
const [invoice, removedInvoice] = [randomUUID(), randomUUID()];
const context = { by: { operator: 'Olive' }, now: new Date('2027-04-02T00:00:00Z') };
const pdf = Buffer.from('%PDF-1.7\nan example receipt');
const quota = 100;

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
  await server.withTenant(mine, async (client) => {
    const [account, bank, upload] = [randomUUID(), randomUUID(), randomUUID()];
    const add = (text: string, ...values: unknown[]) => client.query(text, [mine, ...values]);
    await add("INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, $2, '100', 'Cheque', 'asset')", account);
    await add(
      `INSERT INTO bank_accounts (tenant_id, id, account_id, label, currency, first_date, mapping)
       VALUES ($1, $2, $3, 'Everyday', 'NZD', '2027-04-01', '{}')`,
      bank,
      account,
    );
    await add("INSERT INTO bank_uploads (tenant_id, id, bank_account_id, source) VALUES ($1, $2, $3, 'feed')", upload, bank);
    await add(
      `INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id, removed_at)
       VALUES ($1, $2, $4, $5, NULL), ($1, $3, $4, $5, now())`,
      bankLine,
      removedLine,
      bank,
      upload,
    );
    await add(
      `INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
       VALUES ($1, $2, 'bill', 'B-1', 'Example Supplier', '2027-04-01', 'NZD')`,
      document,
    );
    await add(
      `INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency, removed_at)
       VALUES ($1, $2, 'invoice', 'I-1', 'Example Customer', '2027-04-01', 'NZD', NULL),
         ($1, $3, 'invoice', 'I-2', 'Example Customer', '2027-04-01', 'NZD', now())`,
      invoice,
      removedInvoice,
    );
    await add(
      `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
       VALUES ($1, $2, 'opening', 'acc:opening/1', '2027-04-01')`,
      journal,
    );
    await add("INSERT INTO journals (tenant_id, posting_id, reason, operator) VALUES ($1, $2, 'Example', 'Olive')", journal);
  });
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

const add = (tenant: string, content: Buffer, given = 'receipt.pdf') =>
  addFile(server, tenant, { name: given, content }, quota, context);

async function added(tenant: string, content: Buffer): Promise<string> {
  const result = await add(tenant, content);
  assert.ok('id' in result);
  return result.id;
}

const rows = async <T extends pg.QueryResultRow>(tenant: string, text: string): Promise<T[]> =>
  server.withTenant(tenant, async (client) => (await client.query<T>(text)).rows);

test('the same bytes are kept once for a tenant, and apart for another', async () => {
  const id = await added(mine, pdf);
  assert.deepEqual(await add(mine, pdf, 'again.pdf'), { id, added: false });
  assert.notEqual(await added(theirs, pdf), id);
  assert.deepEqual(await rows(mine, 'SELECT name, media_type, size FROM files'), [
    { name: 'receipt.pdf', media_type: 'application/pdf', size: pdf.length },
  ]);
});

test('an empty file, another type and a file over the quota are refused and not kept', async () => {
  assert.deepEqual(await add(mine, Buffer.alloc(0)), { refused: 'file_empty' });
  assert.deepEqual(await add(mine, Buffer.from('date,amount')), { refused: 'file_type' });
  assert.deepEqual(await add(mine, Buffer.from(`%PDF-${'x'.repeat(quota)}`)), { refused: 'file_quota' });
  assert.equal((await rows(mine, 'SELECT 1 FROM files')).length, 1);
});

test('a file that fills the quota exactly is kept, and one byte more is not', async () => {
  const filled = (length: number) => Buffer.from('%PDF-'.padEnd(length, 'y'));
  const [{ held }] = await rows<{ held: number }>(theirs, 'SELECT coalesce(sum(size), 0)::int AS held FROM files');
  const left = quota - held;
  assert.deepEqual(await add(theirs, filled(left + 1)), { refused: 'file_quota' });
  assert.ok('id' in (await add(theirs, filled(left))));
});

test('an upload waits for another of the same tenant longer than other work waits for a lock', async () => {
  let waiting: Promise<unknown> | undefined;
  let done = false;
  await connected('accounting_server', async (client) => {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`files ${mine}`]);
    waiting = add(mine, pdf).finally(() => (done = true));
    await client.query('SELECT pg_sleep(2.2)');
    assert.equal(done, false);
    await client.query('COMMIT');
  });
  assert.ok('id' in ((await waiting) as object));
});

test('a tenant finds neither the files of another nor what is on its lines', async () => {
  const file = await added(mine, pdf);
  assert.ok(await findFile(server, mine, file));
  assert.equal(await findFile(server, theirs, file), undefined);
  assert.equal(await linkedFiles(server, theirs, { kind: 'bank_line', id: bankLine }), undefined);
});

test('a link is made once, is only marked removed, and can be made again; an unknown target is refused', async () => {
  const file = await added(mine, pdf);
  const line: Target = { kind: 'bank_line', id: bankLine };
  assert.deepEqual(await attachFile(server, mine, file, line, context), { changed: true });
  assert.deepEqual(await attachFile(server, mine, file, line, context), { changed: false });
  assert.deepEqual(await attachFile(server, mine, file, { kind: 'bill', id: document }, context), { changed: true });
  assert.ok((await documentDetail(server, mine, 'bill', document, () => true))!.actions.includes('remove_file'));
  await detachFile(server, mine, file, { kind: 'bill', id: document }, context);
  assert.ok(!(await documentDetail(server, mine, 'bill', document, () => true))!.actions.includes('remove_file'));
  assert.deepEqual(await detachFile(server, mine, file, line, context), { changed: true });
  assert.deepEqual(await detachFile(server, mine, file, line, context), { changed: false });
  assert.deepEqual(await attachFile(server, mine, file, line, context), { changed: true });
  assert.equal(await linkedFiles(server, mine, { kind: 'invoice', id: document }), undefined);
  assert.deepEqual(await attachFile(server, mine, file, { kind: 'invoice', id: invoice }, context), { changed: true });
  assert.equal((await linkedFiles(server, mine, { kind: 'invoice', id: invoice }))!.length, 1);
  for (const target of [{ kind: 'invoice', id: document }, { kind: 'invoice', id: removedInvoice }, { kind: 'bank_line', id: removedLine }, { kind: 'journal', id: randomUUID() }] as const)
    assert.deepEqual(await attachFile(server, mine, file, target, context), { refused: 'unknown_target' });
  assert.deepEqual(await attachFile(server, theirs, file, line, context), { refused: 'unknown_file' });
  const other = await added(theirs, pdf);
  for (const target of [line, { kind: 'bill', id: document }, { kind: 'journal', id: journal }] as const)
    assert.deepEqual(await attachFile(server, theirs, other, target, context), { refused: 'unknown_target' });
  assert.deepEqual(await attachFile(server, mine, file, { kind: 'journal', id: journal }, context), { changed: true });
  const links = await rows(mine, 'SELECT removed_at IS NULL AS live FROM file_links ORDER BY live');
  assert.deepEqual(links.map(({ live }) => live), [false, false, true, true, true]);
  const events = await rows(mine, "SELECT action FROM events WHERE action LIKE 'file\\_%' ORDER BY seq");
  assert.deepEqual(
    events.map(({ action }) => action),
    ['file_added', 'file_attached', 'file_attached', 'file_detached', 'file_detached', 'file_attached', 'file_attached', 'file_attached'],
  );
});

test('neither a file nor a removed link can be changed or deleted', async () => {
  for (const text of ["UPDATE files SET name = 'other'", 'DELETE FROM files', 'DELETE FROM file_links'])
    await assert.rejects(rows(mine, text), /permission denied/);
  await assert.rejects(rows(mine, 'UPDATE file_links SET removed_at = NULL WHERE removed_at IS NOT NULL'), /only removed, once/);
  await connected('postgres', async (client) => {
    for (const text of ["UPDATE files SET name = 'other'", 'DELETE FROM files', 'DELETE FROM file_links', 'TRUNCATE files, file_links'])
      await assert.rejects(client.query(text), /is not allowed/);
  });
});

test('a refused insert does not repeat the bytes or the name in its error', async () => {
  const insert = server.withTenant(mine, (client) =>
    client.query(
      `INSERT INTO files (tenant_id, id, sha256, media_type, size, name, content, added_at)
       VALUES ($1, gen_random_uuid(), sha256('secret'), 'application/pdf', 6, 'secret/name', 'secret', now())`,
      [mine],
    ),
  );
  await assert.rejects(insert, (error: pg.DatabaseError) => {
    assert.equal(error.code, '23514');
    assert.match(error.message, /files_name_check/);
    assert.equal(error.detail, undefined);
    assert.ok(!error.message.includes('secret') && !error.message.includes('736563726574'));
    return true;
  });
});

test('the database refuses a file under another hash, and a link with two targets or none', async () => {
  const forged = `INSERT INTO files (tenant_id, id, sha256, media_type, size, name, content, added_at)
    VALUES ('${mine}', gen_random_uuid(), sha256('other'), 'application/pdf', 6, 'a.pdf', 'secret', now())`;
  await assert.rejects(rows(mine, forged), /files_check/);
  const file = await added(mine, pdf);
  for (const targets of [`'${bankLine}', '${document}'`, 'NULL, NULL'])
    await assert.rejects(
      rows(
        mine,
        `INSERT INTO file_links (tenant_id, id, file_id, bank_line_id, document_id, linked_at)
         VALUES ('${mine}', gen_random_uuid(), '${file}', ${targets}, now())`,
      ),
      /file_links_check/,
    );
});

test('an export holds each file unchanged, and its tables without the bytes', async () => {
  const parts: Buffer[] = [];
  await snapshot(server, mine, context.now, async (chunks) => {
    for await (const part of chunks) parts.push(part);
  });
  const bytes = Buffer.concat(parts);
  const found = new Map<string, Buffer>();
  for (let from = 0; bytes.readUInt32LE(from) === 0x04034b50; ) {
    const [packed, length] = [bytes.readUInt32LE(from + 18), bytes.readUInt16LE(from + 26)];
    const data = from + 30 + length;
    found.set(bytes.toString('utf8', from + 30, data), inflateRawSync(bytes.subarray(data, data + packed)));
    from = data + packed;
  }
  const sha256 = createHash('sha256').update(pdf).digest('hex');
  const manifest = JSON.parse(found.get('manifest.json')!.toString());
  assert.deepEqual(manifest.files, [{ name: `files/${sha256}.pdf`, sha256, bytes: pdf.length }]);
  assert.deepEqual(found.get(`files/${sha256}.pdf`), pdf);
  const [listed] = manifest.tables.find(({ table }: { table: string }) => table === 'files').files;
  assert.equal(found.get(listed.name)!.toString().split('\r\n')[0], 'tenant_id,id,sha256,media_type,size,name,added_at');
});

test('an upload for a target that has gone keeps nothing, and leaves a file the books already held', async () => {
  const gone: Target = { kind: 'invoice', id: removedInvoice };
  await added(mine, pdf);
  const state = () => rows(mine, 'SELECT (SELECT count(*) FROM files) AS files, (SELECT count(*) FROM file_links) AS links, (SELECT count(*) FROM events) AS events');
  const before = await state();
  for (const content of [pdf, Buffer.from('%PDF-1.7\nanother receipt')])
    assert.deepEqual(await addFile(server, mine, { name: 'late.pdf', content }, quota, context, gone), { refused: 'unknown_target' });
  assert.deepEqual(await addFile(server, theirs, { name: 'theirs.pdf', content: pdf }, quota, context, { kind: 'invoice', id: invoice }), { refused: 'unknown_target' });
  assert.deepEqual(await state(), before);
});

test('an upload stores a file and links it at once, also when the books already hold it', async () => {
  const content = Buffer.from('%PDF-1.7\nlinked');
  const result = await addFile(server, mine, { name: 'linked.pdf', content }, quota, context, { kind: 'invoice', id: invoice });
  assert.ok('id' in result && result.added);
  assert.deepEqual(await addFile(server, mine, { name: 'again.pdf', content }, quota, context, { kind: 'bill', id: document }), { id: result.id, added: false, on: { kind: 'invoice', id: invoice } });
  for (const target of [{ kind: 'invoice', id: invoice }, { kind: 'bill', id: document }] as const)
    assert.ok((await linkedFiles(server, mine, target))!.some(({ id }) => id === result.id));
});

test('what was removed is not said to hold a file', async () => {
  const content = Buffer.from('%PDF-1.7\non a removed invoice');
  const result = await addFile(server, mine, { name: 'old.pdf', content }, quota, context);
  assert.ok('id' in result);
  await rows(mine, `INSERT INTO file_links (tenant_id, id, file_id, document_id, linked_at) VALUES ('${mine}', gen_random_uuid(), '${result.id}', '${removedInvoice}', now())`);
  await rows(mine, `INSERT INTO file_links (tenant_id, id, file_id, bank_line_id, linked_at) VALUES ('${mine}', gen_random_uuid(), '${result.id}', '${removedLine}', now())`);
  assert.deepEqual(await addFile(server, mine, { name: 'old.pdf', content }, quota, context, { kind: 'bill', id: document }), { id: result.id, added: false });
});

test('a bank line or a journal that has a file is named', async () => {
  for (const held of [{ kind: 'bank_line', id: bankLine }, { kind: 'journal', id: journal }] as const) {
    const file = { name: 'held.pdf', content: Buffer.from(`%PDF-1.7\non a ${held.kind}`) };
    const result = await addFile(server, mine, file, 1_000_000, context, held);
    assert.ok('id' in result);
    assert.deepEqual(await addFile(server, mine, file, 1_000_000, context, { kind: 'bill', id: document }), { id: result.id, added: false, on: { kind: held.kind === 'journal' ? 'journal' : 'line', id: held.id } });
  }
});

test('an upload whose link fails keeps no file either', async () => {
  const state = () => rows(mine, 'SELECT (SELECT count(*) FROM files) AS files, (SELECT count(*) FROM events) AS events');
  const before = await state();
  const ddl = (text: string) => connected('postgres', (client) => client.query(text));
  await ddl(`CREATE FUNCTION fail_link() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE 'no link'; END $$;
    CREATE TRIGGER fail_link BEFORE INSERT ON file_links FOR EACH ROW EXECUTE FUNCTION fail_link()`);
  const upload = addFile(server, mine, { name: 'lost.pdf', content: Buffer.from('%PDF-1.7\nlost') }, 1000, context, { kind: 'invoice', id: invoice });
  await assert.rejects(upload, /no link/).finally(() => ddl('DROP TRIGGER fail_link ON file_links; DROP FUNCTION fail_link()'));
  assert.deepEqual(await state(), before);
});

test('a waiting receipt moves to a line and its draft is discarded, both or neither, and only while nothing is written on it', async () => {
  const nothing = { supplier: null, number: null, date: null, dueDate: null, currency: null, reference: null, note: null, lines: [] };
  const [waiting, written] = [randomUUID(), randomUUID()];
  for (const [draft, text] of [[waiting, 'waiting'], [written, 'written']] as const) {
    await createDraft(server, mine, draft, nothing, context);
    await addFile(server, mine, { name: `${text}.pdf`, content: Buffer.from(`%PDF-1.7\n${text}`) }, 1_000_000, context, { kind: 'draft', id: draft });
  }
  await changeDraft(server, mine, written, 1, { ...nothing, note: 'mine' }, context);
  const [bare, two, named, lined] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  for (const draft of [bare, two]) await createDraft(server, mine, draft, nothing, context);
  await createDraft(server, mine, named, { ...nothing, supplier: 'Harbour Supplies' }, context);
  await createDraft(server, mine, lined, { ...nothing, lines: [{ description: 'hinges', account: null, amount: null, tax: null, taxCode: null }] }, context);
  for (const draft of [named, lined]) {
    await addFile(server, mine, { name: `${draft}.pdf`, content: Buffer.from(`%PDF-1.7\n${draft}`) }, 1_000_000, context, { kind: 'draft', id: draft });
  }
  for (const text of ['one', 'other']) {
    await addFile(server, mine, { name: `${text}.pdf`, content: Buffer.from(`%PDF-1.7\n${text}`) }, 1_000_000, context, { kind: 'draft', id: two });
  }
  assert.deepEqual((await waitingReceipts(server, mine)).receipts.map(({ draft, name }) => [draft, name]), [[waiting, 'waiting.pdf']]);
  assert.deepEqual((await waitingReceipts(server, theirs)).receipts, []);
  for (const draft of [written, bare, two, named, lined]) assert.equal(await useReceipt(server, mine, draft, bankLine, context), 'not_waiting');
  assert.equal(await useReceipt(server, mine, waiting, removedLine, context), 'unknown_target');
  assert.equal(await useReceipt(server, theirs, waiting, bankLine, context), 'unknown_target');
  assert.equal((await waitingReceipts(server, mine)).receipts.length, 1);
  const ddl = (text: string) => connected('postgres', (client) => client.query(text));
  await ddl(`CREATE FUNCTION fail_discard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE 'no discard'; END $$;
    CREATE TRIGGER fail_discard BEFORE UPDATE ON bill_drafts FOR EACH ROW EXECUTE FUNCTION fail_discard()`);
  await assert.rejects(useReceipt(server, mine, waiting, bankLine, context), /no discard/).finally(() => ddl('DROP TRIGGER fail_discard ON bill_drafts; DROP FUNCTION fail_discard()'));
  assert.equal((await waitingReceipts(server, mine)).receipts.length, 1);
  for (const _ of ['sent', 'sent again']) assert.equal(await useReceipt(server, mine, waiting, bankLine, context), 'used');
  assert.ok((await linkedFiles(server, mine, { kind: 'bank_line', id: bankLine }))!.some(({ name }) => name === 'waiting.pdf'));
  assert.deepEqual((await waitingReceipts(server, mine)).receipts, []);

  const file = (await linkedFiles(server, mine, { kind: 'bank_line', id: bankLine }))!.find(({ name }) => name === 'waiting.pdf')!.id;
  assert.equal(await keepReceipt(server, mine, file, bankLine, context), 'unknown_target');
  await detachFile(server, mine, file, { kind: 'bank_line', id: bankLine }, context);
  assert.equal(await keepReceipt(server, theirs, file, bankLine, context), 'unknown_target');
  const drafts = async () => {
    let n = 0;
    await connected('postgres', async (client) => {
      n = (await client.query<{ n: number }>('SELECT count(*)::int AS n FROM bill_drafts')).rows[0]!.n;
    });
    return n;
  };
  const before = await drafts();
  await ddl(`CREATE FUNCTION fail_link() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE 'no link'; END $$;
    CREATE TRIGGER fail_link BEFORE INSERT ON file_links FOR EACH ROW EXECUTE FUNCTION fail_link()`);
  await assert.rejects(keepReceipt(server, mine, file, bankLine, context), /no link/).finally(() => ddl('DROP TRIGGER fail_link ON file_links; DROP FUNCTION fail_link()'));
  assert.equal(await drafts(), before);
  for (const _ of ['sent', 'sent again']) assert.equal(await keepReceipt(server, mine, file, bankLine, context), 'kept');
  assert.equal(await drafts(), before + 1);
  assert.deepEqual((await waitingReceipts(server, mine)).receipts.map(({ name, type }) => [name, type]), [['waiting.pdf', 'application/pdf']]);

  await ddl("UPDATE bill_drafts SET note = 'taxi' WHERE discarded_at IS NULL AND id IN (SELECT draft_id FROM file_links WHERE removed_at IS NULL)");
  assert.equal(await keepReceipt(server, mine, file, bankLine, context), 'elsewhere');
  assert.equal(await drafts(), before + 1);
});
