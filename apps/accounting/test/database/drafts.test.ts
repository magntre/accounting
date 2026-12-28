import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { setInUse } from '../../src/books/account-use.ts';
import { importAccounts } from '../../src/books/import-accounts.ts';
import { reportLineAccounts } from '../../src/reports/lines.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { addFile, attachFile, detachFile, linkedFiles } from '../../src/files/store.ts';
import { approveDraft, planApproval } from '../../src/documents/approve.ts';
import { journalSaid } from '../../src/reports/journal-file.ts';
import type { JournalLine } from '../../src/reports/journal-walk.ts';
import { addCredit, planCredit } from '../../src/documents/credits.ts';
import { likelyTwice } from '../../src/documents/likely.ts';
import { recordSupplyInfo, withdrawSupplyInfo } from '../../src/documents/supply-info.ts';
import { menuFigures } from '../../src/menu/figures.ts';
import { undoCredit } from '../../src/documents/credit-undo.ts';
import { documentDetail, documentList } from '../../src/documents/pages.ts';
import { voidDocument } from '../../src/documents/void.ts';
import { numberBill } from '../../src/documents/number-bill.ts';
import { planSetOff, setOff, type SetOff } from '../../src/documents/set-off.ts';
import { payOther, planOtherPayment, undoOtherPayment, type OtherPayment } from '../../src/documents/paid-other.ts';
import { takeDues } from '../../src/tax/filing.ts';
import { duesWithin } from '../../src/tax/returns.ts';
import { undoWriteOff, writeOffTax } from '../../src/tax/write-off.ts';
import { openDocuments, payableFromBank, saveCoding } from '../../src/bank/coding.ts';
import { exit, run, type Host } from '../../src/commands.ts';
import { shownPlan } from '../../src/bank/submit-coding.ts';
import { planReversal, saveReversal } from '../../src/books/reversal.ts';
import { listRefused } from '../../src/menu/refused.ts';
import { lateRows } from '../../src/reports/booked-later.ts';
import { heldAt } from '../../src/reports/fx-position.ts';
import { everyOpenOn, openOn } from '../../src/reports/owed.ts';
import { unpaidTax, type UnpaidTax } from '../../src/tax/account-check.ts';
import { removeItem } from '../../src/documents/open-items.ts';
import { changeInvoiceDraft, createInvoiceDraft, discardInvoiceDraft, findInvoiceDraft, listInvoiceDrafts, readInvoiceFields } from '../../src/documents/invoice-drafts.ts';
import { changeDraft, createDraft, discardDraft, findDraft, listDrafts, readFields } from '../../src/documents/drafts.ts';
import type { Refused } from '../../src/refusal.ts';

const summed = (documents: UnpaidTax[]) => documents.reduce((sum, { tax }) => sum + tax, 0n);

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [mine, theirs] = [randomUUID(), randomUUID()];
const context = { by: { operator: 'Olive' }, now: new Date('2027-04-02T00:00:00Z'), maxAgeDays: 4 };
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
  assert.deepEqual(await findDraft(server, mine, id), { ...changed.draft, repeated: false });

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

test('an invoice draft is saved by revision, is its tenant own, and stays discarded', async () => {
  const id = randomUUID();
  await server.withTenant(mine, (client) =>
    client.query(`INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, gen_random_uuid(), '260', 'Other sales', 'income')`, [mine]));
  const stop = () => setInUse(server, mine, { code: '260', inUse: false, dryRun: true, by: context.by, now: context.now });
  const lines = [{ account: '260', amount: '11500' }];
  const sale = readInvoiceFields({ customer: 'Example Customer', date: '2027-04-01', currency: 'NZD', lines })!;
  const dearer = { ...sale, reference: 'PO 7' };
  const saved = { draft: { id, revision: 1, ...sale } };
  assert.deepEqual(await createInvoiceDraft(server, mine, id, sale, context), saved);
  assert.deepEqual(await createInvoiceDraft(server, mine, id, sale, context), saved);
  const held = await stop();
  assert.equal('refused' in held && held.refused[0].code, 'held_invoice_draft');
  const bill = randomUUID();
  await createDraft(server, mine, bill, { ...typed, lines: [{ ...typed.lines[0]!, account: '260' }] }, context);
  const holds = async () => {
    const answer = await stop();
    return 'refused' in answer && answer.refused[0].code;
  };
  assert.equal(await holds(), 'held_bill_draft');
  await server.withTenant(mine, (client) => client.query('UPDATE bill_drafts SET approved_at = $2 WHERE id = $1', [bill, context.now]));
  assert.equal(await holds(), 'held_invoice_draft');
  assert.deepEqual(await createInvoiceDraft(server, mine, id, dearer, context), { refused: 'changed' });
  assert.deepEqual(await changeInvoiceDraft(server, mine, id, 1, dearer, context), { draft: { id, revision: 2, ...dearer } });
  assert.deepEqual(await changeInvoiceDraft(server, mine, id, 1, sale, context), { refused: 'changed' });
  await createInvoiceDraft(server, theirs, randomUUID(), sale, context);
  assert.deepEqual(await listInvoiceDrafts(server, mine), { drafts: [{ id, revision: 2, ...dearer }], next: null });

  assert.deepEqual(await listInvoiceDrafts(server, mine, id), { drafts: [], next: null });

  assert.equal(await findInvoiceDraft(server, theirs, id), undefined);
  assert.deepEqual(await changeInvoiceDraft(server, theirs, id, 2, sale, context), { refused: 'unknown' });
  assert.equal(await discardInvoiceDraft(server, theirs, id, context), false);

  assert.equal(await discardInvoiceDraft(server, mine, id, context), true);
  assert.deepEqual(await stop(), { changed: false, balances: [] });
  assert.equal(await findInvoiceDraft(server, mine, id), undefined);
  assert.deepEqual(await changeInvoiceDraft(server, mine, id, 2, sale, context), { refused: 'unknown' });
  await server.withTenant(mine, async (client) => {
    const { rows } = await client.query('SELECT action FROM events WHERE subject = $1 ORDER BY seq', [id]);
    assert.deepEqual(rows.map(({ action }) => action), ['invoice_drafted', 'invoice_draft_changed', 'invoice_draft_discarded']);
  });
  for (const sql of ['UPDATE invoice_drafts SET discarded_at = NULL', 'DELETE FROM invoice_drafts'])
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
  const second = await addFile(server, mine, { name: 'appendix.pdf', content: Buffer.from('%PDF-1.7\na second page') }, 100, context);
  assert.ok('id' in second);
  await attachFile(server, mine, second.id, draft, { ...context, now: new Date('2027-04-03T00:00:00Z') });
  const named = async (fileNames?: boolean) => (await listDrafts(server, mine, undefined, fileNames)).drafts.find((each) => each.id === id)!.file;
  assert.deepEqual([await named(true), await named()], ['bill.pdf', null]);
  await detachFile(server, mine, added.id, draft, context);
  assert.equal(await named(true), 'appendix.pdf');
  assert.equal(await linkedFiles(server, theirs, draft), undefined);
  assert.deepEqual(await attachFile(server, theirs, added.id, draft, context), { refused: 'unknown_file' });
  const other = await addFile(server, theirs, { name: 'bill.pdf', content: Buffer.from('%PDF-1.7\nanother bill') }, 100, context);
  assert.ok('id' in other);
  assert.deepEqual(await attachFile(server, theirs, other.id, draft, context), { refused: 'unknown_target' });
  await discardDraft(server, mine, id, context);
  assert.equal(await linkedFiles(server, mine, draft), undefined);
  assert.deepEqual(await attachFile(server, mine, added.id, draft, context), { refused: 'unknown_target' });
});

test('a file held already says which waiting draft has it, and not a discarded one', async () => {
  const [first, second, third] = [randomUUID(), randomUUID(), randomUUID()];
  const content = Buffer.from('%PDF-1.7\na receipt added again');
  const addTo = async (id: string) => {
    await createDraft(server, mine, id, typed, context);
    const added = await addFile(server, mine, { name: 'receipt.pdf', content }, 1_000_000, context, { kind: 'draft', id });
    return 'on' in added ? added.on : undefined;
  };
  assert.equal(await addTo(first), undefined);
  assert.deepEqual(await addTo(second), { kind: 'draft', id: first });
  await discardDraft(server, mine, first, context);
  await discardDraft(server, mine, second, context);
  assert.equal(await addTo(third), undefined);
  await discardDraft(server, mine, third, context);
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
  assert.deepEqual(await menuFigures(server, theirs, (permission) => permission === 'purchases.drafts.approve', context.now), { draftBills: 101 });
  assert.deepEqual(await listDrafts(server, mine, first.next!), { drafts: [], next: null });
});

test('an approved draft becomes a bill once, with its posting and its file, and is no draft any more', async () => {
  const sent: string[] = [];
  const send = async (tenant: string) => void sent.push(tenant);
  const early = randomUUID();
  await createDraft(server, mine, early, readFields({ supplier: 'Early', number: '1', date: '2027-04-01', lines: [{ amount: '1' }] })!, context);
  const chartless = await approveDraft(server, send, mine, { id: early, revision: 1 }, context);
  assert.equal('refused' in chartless && chartless.refused[0]!.code, 'no_chart');
  await server.withTenant(mine, (client) =>
    client.query(`INSERT INTO accounts (tenant_id, id, code, name, type, role) VALUES
      ($1, gen_random_uuid(), '400', 'Supplies', 'expense', NULL),
      ($1, gen_random_uuid(), '800', 'Payable', 'liability', 'payable'),
      ($1, gen_random_uuid(), '820', 'Tax pending', 'liability', 'tax_pending')`, [mine]));
  const id = randomUUID();
  const fields = readFields({ supplier: 'Example  Supplier', number: 'b 7', date: '2027-04-01', lines: [{ account: '400', amount: '11500' }] })!;
  await createDraft(server, mine, id, fields, context);
  const added = await addFile(server, mine, { name: 'b7.pdf', content: Buffer.from('%PDF-1.7\nbill seven') }, 1000, context);
  assert.ok('id' in added);
  await attachFile(server, mine, added.id, { kind: 'draft', id }, context);

  const approve = (asked: { id: string; revision: number }, tenant = mine) => approveDraft(server, send, tenant, asked, context);
  assert.deepEqual(await approve({ id, revision: 1 }, theirs), { stale: 'unknown' });
  assert.deepEqual(await approve({ id, revision: 2 }), { stale: 'changed' });
  const waiting = async () => (await menuFigures(server, mine, (permission) => permission === 'purchases.drafts.approve', context.now)).draftBills!;
  const before = await waiting();
  assert.deepEqual(await approve({ id, revision: 1 }), { id });
  assert.equal(await waiting(), before - 1);
  assert.deepEqual(await approve({ id, revision: 1 }), { id });
  assert.deepEqual(sent, [mine, mine]);

  assert.equal(await findDraft(server, mine, id), undefined);
  assert.deepEqual(await createDraft(server, mine, id, fields, context), { refused: 'changed' });
  assert.equal(await discardDraft(server, mine, id, context), false);
  assert.equal(await linkedFiles(server, mine, { kind: 'draft', id }), undefined);
  assert.deepEqual(await attachFile(server, mine, added.id, { kind: 'draft', id }, context), { refused: 'unknown_target' });
  const bill = (await documentDetail(server, mine, 'bill', id, () => false))!;
  assert.equal(bill.bookedOn, undefined);
  assert.deepEqual([bill.number, bill.party, bill.total.amount, bill.booking.state], ['b 7', 'Example  Supplier', '11500', 'pending']);
  assert.deepEqual((await linkedFiles(server, mine, { kind: 'bill', id }))!.map((file) => file.id), [added.id]);
  const files = async (may: boolean) => (await documentDetail(server, mine, 'bill', id, () => may))!.history
    .filter(({ what }) => what.startsWith('file_')).map(({ what, by, name }) => `${what} ${by} ${name}`);
  assert.deepEqual([await files(true), await files(false)], [['file_added Olive b7.pdf'], ['file_added Olive null']]);
  await detachFile(server, mine, added.id, { kind: 'bill', id }, context);
  assert.deepEqual(await files(true), ['file_added Olive b7.pdf', 'file_removed Olive b7.pdf']);
  await attachFile(server, mine, added.id, { kind: 'bill', id }, context);
  const later = randomUUID();
  await createDraft(server, mine, later, fields, context);
  const held = await addFile(server, mine, { name: 'b7.pdf', content: Buffer.from('%PDF-1.7\nbill seven') }, 1_000_000, context, { kind: 'draft', id: later });
  assert.deepEqual('on' in held && held.on, { kind: 'bill', id });
  await discardDraft(server, mine, later, context);
  await server.withTenant(mine, async (client) => {
    const { rows } = await client.query('SELECT p.kind, l.side, l.amount::int AS amount FROM postings p JOIN posting_lines l ON l.posting_id = p.id ORDER BY l.position');
    assert.deepEqual(rows, [{ kind: 'bill', side: 'debit', amount: 11500 }, { kind: 'bill', side: 'credit', amount: 11500 }]);
  });

  await assert.rejects(connected('accounting_migrator', async (client) => {
    await client.query(`SELECT set_config('app.tenant_id', '${mine}', false)`);
    await client.query("UPDATE bill_drafts SET note = 'late'");
  }), { code: 'P0001' });
  const payable = () => server.withTenant(mine, async (client) =>
    (await client.query(`SELECT FROM documents d WHERE d.tenant_id = $1 AND d.id = $2 AND ${payableFromBank}`, [mine, id])).rowCount);
  assert.equal(await payable(), 1);
  await server.withTenant(mine, (client) => client.query("UPDATE postings SET state = 'refused', refusal = 'PERIOD_LOCKED' WHERE kind = 'bill'"));
  assert.equal(await payable(), 0);
  const [refusedOne] = (await server.withTenant(mine, (client) => listRefused(client, mine))).bookings;
  assert.equal(refusedOne!.what, 'Bill b 7, Example  Supplier');

  const again = randomUUID();
  await createDraft(server, mine, again, { ...fields, supplier: null }, context);
  const unnamed = await approve({ id: again, revision: 1 });
  assert.equal('refused' in unnamed && unnamed.refused[0]!.code, 'supplier');
  assert.ok(await findDraft(server, mine, again));
  await changeDraft(server, mine, again, 1, { ...fields, supplier: 'example supplier', number: 'B7' }, context);
  const taken = await approve({ id: again, revision: 2 });
  assert.equal('refused' in taken && taken.refused[0]!.code, 'bill_exists');
  assert.equal(sent.length, 2);

  const contactOf = (document: string) =>
    server.withTenant(mine, async (client) =>
      (await client.query('SELECT c.name FROM documents d JOIN contacts c ON c.tenant_id = d.tenant_id AND c.id = d.contact_id WHERE d.id = $1', [document])).rows[0]!.name,
    );
  assert.equal(await contactOf(id), 'EXAMPLE  supplier');
  await server.withTenant(mine, (client) => client.query("UPDATE contacts SET name = 'Renamed Supplier' WHERE name = 'EXAMPLE  supplier'"));
  await changeDraft(server, mine, again, 2, { ...fields, supplier: 'renamed supplier', number: 'B7' }, context);
  const renamed = await approve({ id: again, revision: 3 });
  assert.equal('refused' in renamed && renamed.refused[0]!.code, 'bill_exists');
  await changeDraft(server, mine, again, 3, { ...fields, supplier: 'New  Firm', number: 'B7' }, context);
  assert.deepEqual(await approve({ id: again, revision: 4 }), { id: again });
  assert.equal(await contactOf(again), 'New Firm');

  const twice = randomUUID();
  await createDraft(server, mine, twice, { ...fields, supplier: 'renamed supplier', number: 'b8' }, context);
  const planned = await planApproval(server, mine, { id: twice, revision: 1 }, context);
  assert.ok('entry' in planned, JSON.stringify(planned));
  assert.deepEqual(planned.warnings.map(({ code, value }) => [code, value]), [['likely_bill', id]]);
  assert.deepEqual([planned.date, planned.total.amount, planned.rate, planned.contact.name], ['2027-04-01', '11500', null, 'Renamed Supplier']);
  assert.match(planned.contact.id!, /^[0-9a-f-]{36}$/);
  assert.deepEqual(planned.entry.map(({ code, side, amount }) => [code, side, amount.amount]), [['400', 'debit', '11500'], ['800', 'credit', '11500']]);
  assert.deepEqual(planned.tax, []);
  assert.deepEqual(await planApproval(server, mine, { id, revision: 1 }, context), { stale: 'changed' });
  assert.deepEqual(await planApproval(server, mine, { id: twice, revision: 2 }, context), { stale: 'changed' });
  assert.deepEqual(await planApproval(server, theirs, { id: twice, revision: 1 }, context), { stale: 'unknown' });
  const likely = await approve({ id: twice, revision: 1 });
  assert.deepEqual('refused' in likely && likely.refused.map(({ code, value }) => [code, value]), [['likely_bill', id]]);
  assert.deepEqual(await approveDraft(server, send, mine, { id: twice, revision: 1, anyway: 'two deliveries' }, context), { id: twice });
  assert.deepEqual(
    await server.withTenant(mine, async (client) =>
      (await client.query('SELECT duplicate_note AS note FROM bill_drafts WHERE id = $1', [twice])).rows),
    [{ note: 'two deliveries' }],
  );
  const named = await server.withTenant(mine, async (client) => {
    const { rows } = await client.query(`SELECT d.party, d.document_date::text AS date, d.currency, sum(l.gross)::text AS gross
      FROM documents d JOIN document_lines l ON l.tenant_id = d.tenant_id AND l.document_id = d.id
      WHERE d.id = $1 GROUP BY d.tenant_id, d.id`, [id]);
    const { party, date, currency, gross } = rows[0]!;
    return likelyTwice(client, mine, { party: ` ${party.toUpperCase()} `, date, currency, lines: [{ gross: BigInt(gross) }] });
  });
  assert.ok(named.some(({ value }) => value === id));
  await server.withTenant(mine, (client) => client.query("UPDATE documents SET removed_at = now() WHERE kind = 'bill'"));
  const third = randomUUID();
  await createDraft(server, mine, third, { ...fields, supplier: 'renamed supplier', number: 'b9' }, context);
  await assert.rejects(
    server.withTenant(mine, (client) => client.query("UPDATE bill_drafts SET duplicate_note = '' WHERE id = $1", [third])),
    /bill_drafts_duplicate_note/,
  );
  assert.deepEqual(await approveDraft(server, send, mine, { id: third, revision: 1, anyway: 'not needed' }, context), { id: third });
  assert.deepEqual(
    await server.withTenant(mine, async (client) =>
      (await client.query(`SELECT d.duplicate_note AS note, e.reason FROM bill_drafts d
        JOIN events e ON e.tenant_id = d.tenant_id AND e.subject = d.id AND e.action = 'bill_approved'
        WHERE d.id = ANY($1) ORDER BY e.seq`, [[twice, third]])).rows),
    [{ note: 'two deliveries', reason: 'despite_duplicate' }, { note: null, reason: null }],
  );
  assert.equal((await removeItem(server, mine, id, { by: { operator: 'Olive' }, now: context.now }) as Refused).refused[0]!.code, 'item_booked');
  const [bare, other] = [randomUUID(), randomUUID()];
  for (const draft of [bare, other]) await createDraft(server, mine, draft, { ...fields, supplier: 'Market Stall', number: null }, context);
  assert.deepEqual(await approve({ id: bare, revision: 1 }), { id: bare });
  const alike = await approve({ id: other, revision: 1 });
  assert.deepEqual('refused' in alike && alike.refused.map(({ code, value, on }) => [code, value, on]), [['likely_bill', bare, fields.date]]);
  const previewed = await planApproval(server, mine, { id: other, revision: 1 }, context);
  assert.ok(previewed && 'entry' in previewed, JSON.stringify(previewed));
  assert.deepEqual(previewed.warnings.map(({ value, on }) => [value, on]), [[bare, fields.date]]);
  assert.deepEqual(await approveDraft(server, send, mine, { id: other, revision: 1, anyway: 'two visits' }, context), { id: other });
  const [said] = await server.withTenant(mine, (client) => journalSaid(client, mine, [{ entry_external_id: `acc:bill/${bare}/1` } as JournalLine]));
  assert.equal(said!.documents, 'bill with no number');
  const both = await server.withTenant(mine, async (client) => {
    for (const document of [bare, other]) {
      await client.query(`INSERT INTO invoice_payments (tenant_id, gateway, payment_id, document_id, posting_id, paid_on, amount)
        SELECT tenant_id, 'test', $1::text, $1::uuid, id, current_date, 1 FROM postings WHERE external_id = $2`, [document, `acc:bill/${bare}/1`]);
    }
    return journalSaid(client, mine, [{ entry_external_id: `acc:bill/${bare}/1` } as JournalLine]);
  });
  assert.equal(both[0]!.documents, 'bill with no number; bill with no number');
  for (const changed of [{ kind: 'invoice' }, { source_id: randomUUID() }]) {
    await assert.rejects(
      server.withTenant(mine, (client) => client.query(`INSERT INTO documents
        SELECT (jsonb_populate_record(d, $2::jsonb || jsonb_build_object('id', gen_random_uuid()))).* FROM documents d WHERE d.id = $1`, [bare, changed])),
      /documents_number_check/,
    );
  }
});

test('an approved bill with no number takes one once, unless its supplier has used it', async () => {
  const approved = async (number?: string) => {
    const id = randomUUID();
    await createDraft(server, mine, id, readFields({ supplier: 'Receipt Shop', number, date: '2027-04-01', lines: [{ account: '400', amount: '500' }] })!, context);
    assert.deepEqual(await approveDraft(server, null, mine, { id, revision: 1, anyway: 'two purchases' }, context), { id });
    return id;
  };
  await approved('R 1');
  const id = await approved();
  const add = async (number: string, tenant = mine) => {
    const answer = await numberBill(server, tenant, { id, number }, context);
    return 'refused' in answer ? answer.refused[0]!.code : answer;
  };
  const detail = async () => (await documentDetail(server, mine, 'bill', id, () => true))!;

  assert.ok((await detail()).actions.includes('add_number'));
  assert.deepEqual(await add('R2', theirs), { unknown: true });
  assert.ok(!(await documentDetail(server, mine, 'bill', id, () => false))!.actions.includes('add_number'));
  await assert.rejects(
    server.withTenant(mine, (client) => client.query("UPDATE documents SET number = 'R9', removed_at = now() WHERE id = $1", [id])),
    /takes its number once, and nothing else/,
  );
  assert.equal(await add('r1'), 'bill_exists');
  assert.deepEqual(await add('R2'), { id });
  assert.deepEqual(await add('R2'), { id });
  assert.equal(await add('R3'), 'numbered');
  const numbered = await detail();
  assert.deepEqual([numbered.number, numbered.actions.includes('add_number'), numbered.history.filter(({ what }) => what === 'numbered').length], ['R2', false, 1]);
  await assert.rejects(
    server.withTenant(mine, (client) => client.query("UPDATE documents SET number = 'R4' WHERE id = $1", [id])),
    /only marked as removed/,
  );
});

test('a voided bill is reversed once, stays readable with the reason, and frees its number', async () => {
  const fields = readFields({ supplier: 'Mistaken', number: 'm1', date: '2027-04-01', lines: [{ account: '400', amount: '2300' }] })!;
  const approved = async () => {
    const id = randomUUID();
    await createDraft(server, mine, id, fields, context);
    assert.deepEqual(await approveDraft(server, null, mine, { id, revision: 1 }, context), { id });
    return id;
  };
  const sent: string[] = [];
  const send = async (tenant: string) => void sent.push(tenant);
  const undo = (id: string, tenant = mine, reason = 'wrong supplier', bookOn?: string, lockedThrough?: string) =>
    voidDocument(server, send, tenant, { kind: 'bill', id, reason, bookOn, lockedThrough }, context);
  const refusal = async (id: string, bookOn?: string) => {
    const answer = await undo(id, mine, 'wrong supplier', bookOn);
    return 'refused' in answer ? answer.refused[0]!.code : answer;
  };
  const state = (kind: 'bill' | 'reversal', to: string) =>
    server.withTenant(mine, (client) =>
      client.query(`UPDATE postings SET state = $1, refusal = CASE $1 WHEN 'refused' THEN 'PERIOD_LOCKED through 2027-04-30' END,
        entry_id = CASE $1 WHEN 'booked' THEN id::text END
        WHERE kind = $2 AND state = 'pending'`, [to, kind]));
  const detail = async (id: string) => (await documentDetail(server, mine, 'bill', id, () => true))!;
  const reversals = (id: string) =>
    server.withTenant(mine, async (client) =>
      (await client.query(`SELECT r.state, r.posting_date::text AS date, string_agg(l.side || ' ' || l.amount, ', ' ORDER BY l.position) AS lines
        FROM postings p JOIN postings r ON r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id
        JOIN posting_lines l ON l.tenant_id = r.tenant_id AND l.posting_id = r.id
        WHERE p.external_id = $1 GROUP BY r.tenant_id, r.id`, [`acc:bill/${id}/1`])).rows);

  const id = await approved();
  assert.equal(await refusal(id), 'not_booked');
  await state('bill', 'booked');
  assert.ok((await detail(id)).actions.includes('void'));
  assert.deepEqual(await undo(id, theirs), { unknown: true });
  assert.deepEqual(await undo(id), { id });
  assert.deepEqual(await undo(id, mine, 'another reason'), { id });
  assert.deepEqual(sent, [mine, mine]);
  assert.deepEqual(await reversals(id), [{ state: 'pending', date: '2027-04-01', lines: 'credit 2300, debit 2300' }]);
  const gone = await detail(id);
  assert.deepEqual([gone.voided, gone.owing.amount, gone.actions], [
    { at: context.now.toISOString(), reason: 'wrong supplier', booking: { state: 'pending', refusal: null } }, '0', [],
  ]);
  const listedAs = async (show: 'open' | 'paid' | 'all') =>
    (await documentList(server, mine, 'bill', { show })).documents.filter((bill) => bill.id === id).map(({ isVoid, owing }) => [isVoid, owing.amount]);
  assert.deepEqual([await listedAs('all'), await listedAs('open'), await listedAs('paid')], [[[true, '0']], [], []]);
  const listedOpen = async (bill: string) =>
    (await documentList(server, mine, 'bill')).documents.filter((row) => row.id === bill).map((row) => [row.owing.amount, row.voidRefused, row.unheld]);
  const owedRows = (bill: string) =>
    server.withTenant(mine, async (client) =>
      (await client.query<{ id: string; total: string }>(everyOpenOn, [mine, '2027-05-31'])).rows.filter((row) => row.id === bill).map((row) => row.total));
  assert.deepEqual([await listedOpen(id), await owedRows(id)], [[], []]);
  const revalued = () =>
    server.withTenant(mine, async (client) =>
      (await heldAt(client, mine, '2027-05-31', 'XXX')).reduce((sum, held) => sum + (held.kind === 'payable' ? held.balance : 0n), 0n));
  const voiding = await revalued();
  await state('reversal', 'refused');
  assert.equal(await revalued(), voiding + 2300n);
  assert.deepEqual((await detail(id)).actions, ['void']);
  assert.deepEqual([(await detail(id)).owing.amount, (await detail(id)).voidRefused], ['2300', true]);
  assert.deepEqual([await listedOpen(id), await owedRows(id)], [[['2300', true, undefined]], ['2300']]);
  const closedEarlier = await undo(id, mine, 'wrong supplier', undefined, '2027-04-10');
  assert.equal('refused' in closedEarlier && closedEarlier.refused[0]!.value, '2027-04-11');
  const unread = await voidDocument(server, send, mine, { kind: 'bill', id, reason: 'wrong supplier', lockedThrough: '2027-04-10', ledgerUnread: true }, context);
  assert.equal('refused' in unread && unread.refused[0]!.value, '2027-05-01');
  const listed = (await server.withTenant(mine, (client) => listRefused(client, mine))).bookings.find(({ bill }) => bill === id)!;
  assert.deepEqual([listed.what, listed.action], ['Reversal of bill m1, Mistaken', 'Void the bill again.']);
  assert.equal(await refusal(id), 'period_locked');
  assert.equal(await refusal(id, '2027-05-02'), 'book_on');
  assert.deepEqual(await undo(id, mine, 'wrong supplier', '2027-05-01'), { id });
  assert.deepEqual(await undo(id), { id });
  assert.deepEqual((await reversals(id)).map(({ state, date }) => `${state} ${date}`).sort(), ['pending 2027-05-01', 'refused 2027-04-01']);
  await server.withTenant(mine, (client) =>
    client.query(`UPDATE postings SET state = 'refused', refusal = 'ALREADY_REVERSED' WHERE kind = 'reversal' AND state = 'pending'`));
  assert.deepEqual((await detail(id)).actions, []);
  assert.deepEqual([(await detail(id)).owing.amount, await listedOpen(id), await owedRows(id)], ['0', [], []]);
  const settled = (await server.withTenant(mine, (client) => listRefused(client, mine))).bookings.find(({ bill }) => bill === id)!;
  assert.equal(settled.action, 'Ask your operator: nothing is booked for it.');
  assert.deepEqual(await undo(id), { id });
  assert.equal((await reversals(id)).length, 2);

  const shut = await approved();
  await state('bill', 'booked');
  const early = await undo(shut, mine, 'wrong supplier', undefined, '2027-04-30');
  assert.equal('refused' in early && early.refused[0]!.code, 'period_locked');
  assert.equal((await detail(shut)).voided, null);
  assert.deepEqual(await reversals(shut), []);
  assert.deepEqual(await undo(shut, mine, 'wrong supplier', '2027-05-01', '2027-04-30'), { id: shut });
  assert.deepEqual((await reversals(shut)).map(({ date }) => date), ['2027-05-01']);

  const without = await revalued();
  const untaken = await approved();
  await state('bill', 'refused');
  assert.equal(await revalued(), without);
  assert.deepEqual([(await detail(untaken)).owing.amount, (await detail(untaken)).unheld], ['0', true]);
  assert.deepEqual([await listedOpen(untaken), await owedRows(untaken)], [[['0', undefined, true]], []]);
  const shownOwed = await server.withTenant(mine, async (client) =>
    (await client.query<{ id: string; total: string; refusedTotal: string | null }>(openOn, [mine, '2027-05-31'])).rows.find((row) => row.id === untaken)!);
  assert.deepEqual([shownOwed.total, shownOwed.refusedTotal], ['0', '2300']);
  const offered = async (may: (permission: string) => boolean) =>
    (await documentDetail(server, mine, 'bill', untaken, may))!.bookAgain !== undefined;
  assert.deepEqual([await offered(() => true), await offered((permission) => permission !== 'purchases.drafts.approve')], [true, false]);
  assert.deepEqual(await undo(untaken), { id: untaken });
  assert.equal(await offered(() => true), false);
  assert.ok(!(await server.withTenant(mine, (client) => listRefused(client, mine))).bookings.some(({ bill }) => bill === untaken));
  assert.deepEqual(await reversals(untaken), []);
  assert.equal((await detail(untaken)).voided!.booking.state, 'none');

  const disputed = await approved();
  await state('bill', 'conflicted');
  assert.equal(await refusal(disputed), 'conflicted');
  assert.ok(!(await detail(disputed)).actions.includes('void'));
  const events = await server.withTenant(mine, async (client) =>
    (await client.query(`SELECT FROM events WHERE action = 'document_voided' AND subject = $1`, [id])).rowCount);
  assert.equal(events, 1);
  assert.ok((await detail(id)).history.some(({ what }) => what === 'booked'));
  assert.deepEqual((await detail(id)).history.filter(({ what }) => what !== 'booked').map(({ what, by }) => `${what} ${by}`),
    ['entered Olive', 'approved Olive', 'voided Olive']);
  const item = randomUUID();
  await server.withTenant(mine, (client) =>
    client.query(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
      VALUES ($1, $2, 'bill', 'o1', 'Opening', '2027-01-01', 'NZD')`, [mine, item]));
  assert.equal(await refusal(item), 'open_item');
  await server.withTenant(mine, (client) => client.query('UPDATE documents SET removed_at = now() WHERE id = $1', [item]));
  assert.deepEqual(await undo(item), { unknown: true });
});

test('a bill in dollars keeps its rate and the home value of its lines and tax', async () => {
  await server.withTenant(mine, async (client) => {
    await client.query("INSERT INTO tax_registrations (tenant_id, id, country) VALUES ($1, $1, 'NZ')", [mine]);
    await client.query("INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ($1, '1900-01-01', 3)", [mine]);
    await client.query("INSERT INTO tax_settings VALUES ($1, $1, '2024-04-01', 'payments', 2, 3, 'per_line')", [mine]);
    await client.query(`INSERT INTO rates (tenant_id, operator, currency, rate_date, number, quoted, quote, source)
      VALUES ($1, 'Olive', 'USD', '2027-03-31', 1, 0.5, 'foreign_per_home', 'typed')`, [mine]);
  });
  const id = randomUUID();
  const lines = [{ account: '400', amount: '11500', taxCode: 'standard_purchase', tax: '1500' }];
  await createDraft(server, mine, id, readFields({ supplier: 'Abroad', number: 'u1', date: '2027-04-01', currency: 'USD', lines })!, context);
  const approve = () => approveDraft(server, null, mine, { id, revision: 1, supplyInfo: 'held' }, context);
  const code = async () => {
    const answer = await approve();
    return 'refused' in answer ? answer.refused.map((refusal) => refusal.code) : answer;
  };
  assert.deepEqual(await code(), ['no_role']);
  const unready = await planApproval(server, mine, { id, revision: 1, supplyInfo: 'held' }, context);
  assert.deepEqual('refused' in unready && unready.refused.map((refusal) => 'value' in refusal && refusal.value), ['fx_clearing fx_result']);
  await server.withTenant(mine, async (client) => {
      await client.query(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
        VALUES ($1, gen_random_uuid(), '830', 'FX clearing', 'liability', 'fx_clearing')`, [mine]);
  });
  const planned = await planApproval(server, mine, { id, revision: 1, supplyInfo: 'held' }, context);
  assert.ok('entry' in planned, JSON.stringify(planned));
  assert.deepEqual([planned.total, planned.rate], [
    { amount: '11500', currency: 'USD' }, { quoted: '0.5', quote: 'foreign_per_home', date: '2027-03-31', source: 'typed' },
  ]);
  const dollars = (amount: string) => ({ amount, currency: 'USD' });
  assert.deepEqual(planned.tax, [{ row: 1, code: 'standard_purchase', net: dollars('10000'), tax: dollars('1500'), gross: dollars('11500') }]);
  assert.deepEqual(
    planned.entry.map(({ code, side, amount }) => `${code} ${side} ${amount.amount} ${amount.currency}`).sort(),
    ['400 debit 20000 NZD', '800 credit 11500 USD', '820 debit 3000 NZD', '830 credit 23000 NZD', '830 debit 11500 USD'],
  );
  assert.deepEqual(await approve(), { id });
  await server.withTenant(mine, async (client) => {
    const { rows } = await client.query(
      `SELECT d.currency, d.rate_date::text AS rated, l.gross::int, l.home_net::int, l.home_tax::int, l.home_gross::int,
         t.home_gross::int AS "taxHome", t.rate_source AS source
       FROM documents d JOIN document_lines l ON l.document_id = d.id JOIN tax_rows t ON t.document_id = d.id WHERE d.id = $1`,
      [id],
    );
    assert.deepEqual(rows, [
      { currency: 'USD', rated: '2027-03-31', gross: 11500, home_net: 20000, home_tax: 3000, home_gross: 23000, taxHome: 23000, source: 'typed' },
    ]);
  });
});

test('a bill dated in a locked period is booked on the first open day, and reports to the lock leave it for that day', async () => {
  const id = randomUUID();
  const lines = [{ account: '400', amount: '11500', taxCode: 'standard_purchase', tax: '1500' }];
  await createDraft(server, mine, id, readFields({ supplier: 'Behind', number: 'l1', date: '2027-04-01', lines })!, context);
  const asked = { id, revision: 1, supplyInfo: 'held' as const };
  const lockedThrough = '2027-04-30';
  const reports = (date: string) =>
    server.withTenant(mine, async (client) => ({
      owed: (await client.query<{ id: string }>(everyOpenOn, [mine, date])).rows.some((row) => row.id === id),
      pending: summed(await unpaidTax(client, mine, date)),
      payable: (await heldAt(client, mine, date, 'USD')).reduce((sum, { kind, balance }) => sum + (kind === 'payable' ? balance : 0n), 0n),
      late: (await lateRows(client, mine, date)).map(({ role, date: dated, bookedOn, debit }) => [role, dated, bookedOn, debit]),
    }));
  const before = await reports(lockedThrough);

  const planned = await planApproval(server, mine, asked, { ...context, lockedThrough });
  assert.ok('entry' in planned, JSON.stringify(planned));
  assert.deepEqual([planned.date, planned.moved], ['2027-04-01', { bookedOn: '2027-05-01' }]);
  const later = await planApproval(server, mine, asked, { ...context, lockedThrough: '2028-03-31' });
  assert.deepEqual('entry' in later && later.moved, { bookedOn: '2028-04-01', years: { counts: '2029-03-31', not: '2028-03-31' } });
  const refusal = async (bookOn?: string) => {
    const answer = await approveDraft(server, null, mine, { ...asked, lockedThrough, bookOn }, context);
    return 'refused' in answer ? [answer.refused[0]!.code, answer.refused[0]!.value] : answer;
  };
  assert.deepEqual(await refusal(), ['period_locked', '2027-05-01']);
  assert.deepEqual(await refusal('2027-05-02'), ['book_on', '2027-05-01']);
  assert.deepEqual(await refusal('2027-05-01'), { id });
  assert.deepEqual(await approveDraft(server, null, mine, { ...asked, lockedThrough: '2027-05-31' }, context), { id });

  assert.deepEqual(await reports(lockedThrough), { ...before, late: [...before.late, ['payable', '2027-04-01', '2027-05-01', '-11500']] });
  assert.equal((await documentDetail(server, mine, 'bill', id, () => true))!.bookedOn, '2027-05-01');
  const open = await reports('2027-05-01');
  assert.deepEqual([open.owed, open.pending - before.pending, open.late], [true, -1500n, []]);
  assert.equal(open.payable - before.payable, 11500n);

  await server.withTenant(mine, (client) =>
    client.query(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE external_id = $1`, [`acc:bill/${id}/1`]));
  assert.deepEqual(await voidDocument(server, null, mine, { kind: 'bill', id, reason: 'wrong supplier', lockedThrough }, context), { id });
  assert.deepEqual(await reports(lockedThrough), before);
  assert.equal((await documentDetail(server, mine, 'bill', id, () => true))!.bookedOn, undefined);
  await server.withTenant(mine, (client) =>
    client.query(`UPDATE postings SET state = 'refused', refusal = 'PERIOD_LOCKED' WHERE external_id = $1`, [`acc:bill/${id}/1/void`]));
  assert.deepEqual((await reports(lockedThrough)).late.at(-1), ['payable', '2027-04-01', '2027-05-01', '-11500']);
});

async function command(line: string, input: string) {
  const lines: string[] = [];
  const output = { say: (text: string) => lines.push(text), warn: (text: string) => lines.push(text) };
  const host: Host = {
    open: async () => ({ database: new Database(new pg.Pool(at('accounting_server'))) }),
    input: async () => Buffer.from(input),
    serve: () => Promise.reject(new Error('must not serve')),
    listen: () => Promise.reject(new Error('must not serve')),
    stopSignal: () => AbortSignal.abort(),
  };
  assert.equal(await run([...line.split(' '), '--tenant', mine], {}, output, host), exit.done, lines.join('\n'));
}

test('the bill in dollars is paid from an NZD account in two parts, releasing its home value and the tax in NZD', async () => {
  await server.withTenant(mine, (client) =>
    client.query(`INSERT INTO accounts (tenant_id, id, code, name, type, role) VALUES
      ($1, gen_random_uuid(), '100', 'Bank', 'asset', NULL),
      ($1, gen_random_uuid(), '821', 'Tax', 'liability', 'tax'),
      ($1, gen_random_uuid(), '840', 'FX result', 'expense', 'fx_result')`, [mine]));
  const mapping = { date: { column: 'Date', format: 'DD/MM/YYYY' }, amount: 'Amount', description: ['Payee'] };
  await command('bank add --account 100 --label Cheque --first-date 2026-04-01', JSON.stringify(mapping));
  await command('bank import --account 100 --save', 'Date,Amount,Payee\n01/12/2026,-95.00,Abroad\n02/12/2026,-136.00,Abroad');
  const [bill, lines] = await server.withTenant(mine, async (client) => [
    (await client.query<{ id: string }>("SELECT id FROM documents WHERE number = 'u1'")).rows[0]!.id,
    (await client.query<{ id: string }>('SELECT line_id AS id FROM bank_line_versions ORDER BY amount DESC')).rows,
  ] as const);
  const who = { by: { operator: 'Olive' }, now: context.now, maxAgeDays: 4 };
  const parts = [{ document: bill, amount: '-95.00', settles: '-46.00' }];
  const shown = await shownPlan(server, { tenant: mine, line: lines[0]!.id, parts, maxAgeDays: who.maxAgeDays });
  assert.deepEqual('paid' in shown && shown.paid.map(({ amount, tax }) => [amount, tax]), [
    [{ amount: '4600', currency: 'USD' }, { amount: '1200', currency: 'NZD' }],
  ]);
  for (const [index, amount, settles] of [[0, '-95.00', '-46.00'], [1, '-136.00', '-69.00']] as const) {
    const saved = await saveCoding(server, mine, lines[index]!.id, [{ document: bill, amount, settles }], who);
    assert.ok('key' in saved, JSON.stringify(saved));
  }
  const key = await server.withTenant(mine, async (client) => {
    const { rows } = await client.query<{ key: string }>(
      `UPDATE postings p SET state = 'booked', entry_id = p.id::text FROM bank_matches m
       WHERE m.posting_id = p.id AND m.line_id = $1 RETURNING p.external_id AS key`, [lines[1]!.id]);
    return rows[0]!.key;
  });
  const original = await planReversal(server, mine, key);
  assert.ok('id' in original, JSON.stringify(original));
  const reversal = await saveReversal(server, mine, original);
  await server.withTenant(mine, (client) =>
    client.query(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE id = $1`, [reversal]));
  const again = await saveCoding(server, mine, lines[1]!.id, [{ document: bill, amount: '-136.00', settles: '-69.00' }], who);
  assert.ok('key' in again, JSON.stringify(again));
  await server.withTenant(mine, async (client) => {
    const { rows } = await client.query(
      `SELECT a.amount::int, a.home_released::int AS released, u.tax::int, u.home_tax::int AS "homeTax",
         (SELECT string_agg(c.code || ' ' || l.side || ' ' || l.amount || ' ' || l.currency, ', ' ORDER BY l.position)
          FROM posting_lines l JOIN accounts c ON c.id = l.account_id WHERE l.posting_id = m.posting_id) AS entry
       FROM allocations a JOIN bank_matches m ON m.id = a.match_id
       JOIN tax_dues u ON u.posting_id = m.posting_id WHERE m.released_at IS NULL ORDER BY a.amount`,
    );
    assert.deepEqual(rows, [
      {
        amount: 4600,
        released: 9200,
        tax: 600,
        homeTax: 1200,
        entry: '100 credit 9500 NZD, 820 credit 1200 NZD, 821 debit 1200 NZD, 830 debit 9200 NZD, 840 debit 300 NZD, 800 debit 4600 USD, 830 credit 4600 USD',
      },
      {
        amount: 6900,
        released: 13800,
        tax: 900,
        homeTax: 1800,
        entry: '100 credit 13600 NZD, 820 credit 1800 NZD, 821 debit 1800 NZD, 830 debit 13800 NZD, 840 credit 200 NZD, 800 debit 6900 USD, 830 credit 6900 USD',
      },
    ]);
  });
});

test('a bill paid with other money is settled with its tax and history, listed when refused, and undone', async () => {
  await server.withTenant(mine, (client) =>
    client.query(`INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, gen_random_uuid(), '900', 'Own money', 'equity')`, [mine]));
  const bill = randomUUID();
  const lines = [{ account: '400', amount: '11500', taxCode: 'standard_purchase', tax: '1500' }];
  await createDraft(server, mine, bill, readFields({ supplier: 'Own Pocket', number: 'o1', date: '2027-04-01', lines })!, context);
  assert.deepEqual(await approveDraft(server, null, mine, { id: bill, revision: 1, supplyInfo: 'held' }, context), { id: bill });
  const who = { by: { operator: 'Olive' }, now: context.now };
  const asked: OtherPayment = { id: randomUUID(), date: '2027-04-02', account: '900', amount: '4600' };
  const pay = (change: Partial<OtherPayment> = {}, tenant = mine) => payOther(server, null, tenant, bill, { ...asked, ...change }, who);
  const codeOf = async (answer: ReturnType<typeof pay>) => {
    const result = await answer;
    return result && 'refused' in result ? result.refused[0]!.code : result;
  };
  assert.equal(await codeOf(pay({ account: '100' })), 'account');
  assert.equal(await codeOf(pay({ date: '2027-04-03' })), 'bad_date');
  const locked = { ...who, lockedThrough: '2027-04-02' };
  assert.equal(await codeOf(payOther(server, null, mine, bill, asked, locked)), 'period_locked');
  const abroad = (await server.withTenant(mine, (client) => client.query<{ id: string }>("SELECT id FROM documents WHERE number = 'u1'"))).rows[0]!.id;
  assert.equal(await codeOf(payOther(server, null, mine, abroad, asked, who)), 'not-built');
  await assert.rejects(
    server.withTenant(mine, (client) => client.query('INSERT INTO bank_matches (tenant_id, id, posting_id, line_version) SELECT tenant_id, gen_random_uuid(), id, 1 FROM postings LIMIT 1')),
    /bank_matches_line/,
  );
  assert.equal(await codeOf(pay({}, theirs)), undefined);
  const plan = (given: typeof who & { lockedThrough?: string } = who, tenant = mine, change: Partial<OtherPayment> = {}) =>
    planOtherPayment(server, tenant, bill, { ...asked, ...change }, given);
  const nzd = (amount: string) => ({ amount, currency: 'NZD' });
  const whole = await plan();
  assert.ok(whole && !('refused' in whole));
  assert.deepEqual(whole.entry.map(({ code, side, amount }) => `${code} ${side} ${amount.amount}`), [
    '900 credit 4600', '800 debit 4600', '820 credit 600', '821 debit 600',
  ]);
  assert.equal(whole.entry[0]!.name, 'Own money');
  assert.deepEqual(whole.tax, [{ row: 1, code: 'standard_purchase', net: nzd('4000'), tax: nzd('600'), gross: nzd('4600') }]);
  assert.deepEqual([whole.date, whole.dueDay, whole.moved], ['2027-04-02', '2027-04-02', undefined]);
  const late = await plan(locked);
  assert.ok(late && !('refused' in late));
  assert.deepEqual([late.moved?.bookedOn, typeof late.moved?.gst?.periodEnd, late.moved?.gst?.filed], ['2027-04-03', 'string', false]);
  assert.equal(await plan(who, theirs), undefined);
  const over = await plan(who, mine, { amount: '11501' });
  assert.equal(over && 'refused' in over && over.refused[0]!.code, 'outstanding');
  const written = () => server.withTenant(mine, async (client) =>
    (await client.query<{ count: string }>(
      `SELECT concat_ws(' ', (SELECT count(*) FROM postings), (SELECT count(*) FROM bank_matches),
         (SELECT count(*) FROM allocations), (SELECT count(*) FROM tax_dues), (SELECT count(*) FROM events)) AS count`)).rows[0]!.count);
  const before = await written();
  await plan();
  await plan(locked);
  assert.equal(await written(), before);
  assert.deepEqual(await pay(), { id: asked.id });
  const replanned = await plan();
  assert.equal(replanned && 'refused' in replanned && replanned.refused[0]!.value, asked.id);
  assert.deepEqual(await pay(), { id: asked.id });
  assert.equal(await codeOf(pay({ amount: '1' })), 'payment_exists');
  assert.equal(await codeOf(pay({ date: '2027-04-01' })), 'payment_exists');
  assert.equal(await codeOf(pay({ account: '100' })), 'payment_exists');
  assert.equal(await codeOf(pay({ id: randomUUID(), amount: '6901' })), 'outstanding');

  const detail = async () => (await documentDetail(server, mine, 'bill', bill, () => true))!;
  const paid = await detail();
  assert.deepEqual([paid.owing.amount, paid.payments.map(({ from, id, booked, amount }) => [from, id, booked, amount.amount])], [
    '6900', [['other', asked.id, 'pending', '4600']],
  ]);
  assert.ok(paid.history.some(({ what }) => what === 'paid'));
  const posted = () =>
    server.withTenant(mine, async (client) =>
      (await client.query<{ entry: string; due: string }>(
        `SELECT (SELECT string_agg(c.code || ' ' || l.side || ' ' || l.amount, ', ' ORDER BY l.position)
           FROM posting_lines l JOIN accounts c ON c.id = l.account_id WHERE l.posting_id = m.posting_id) AS entry,
           (SELECT u.due_date || ' ' || u.tax FROM tax_dues u WHERE u.posting_id = m.posting_id) AS due
         FROM bank_matches m WHERE m.id = $1`, [asked.id])).rows);
  assert.deepEqual(await posted(), [{ entry: '900 credit 4600, 800 debit 4600, 820 credit 600, 821 debit 600', due: '2027-04-02 600' }]);

  const undo = (tenant = mine) => undoOtherPayment(server, null, tenant, { document: bill, payment: asked.id }, who);
  assert.equal(await codeOf(undo()), 'not_booked');
  assert.equal(await codeOf(undo(theirs)), undefined);
  const settle = (state: string, refusal: string | null) =>
    server.withTenant(mine, (client) =>
      client.query(`UPDATE postings SET state = $1, refusal = $2, entry_id = CASE $1 WHEN 'booked' THEN id::text END
        WHERE state = 'pending' AND (id = (SELECT posting_id FROM bank_matches WHERE id = $3) OR external_id = $4)`,
        [state, refusal, asked.id, `acc:bill/${bill}/1`]));
  await settle('booked', null);
  assert.ok((await detail()).actions.includes('undo_payment'));
  const paying = await voidDocument(server, null, mine, { kind: 'bill', id: bill, reason: 'paid by mistake' }, context);
  assert.equal('refused' in paying && paying.refused[0]!.code, 'bill_paid');
  const closed = { document: bill, payment: asked.id, lockedThrough: '2027-04-02' };
  assert.equal(await codeOf(undoOtherPayment(server, null, mine, closed, who)), 'period_locked');
  assert.deepEqual(await undo(), { id: asked.id });
  assert.equal(await codeOf(pay()), 'payment_exists');
  assert.deepEqual(await undo(), { id: asked.id });
  const going = await detail();
  assert.deepEqual([going.payments[0]!.undoing, going.actions.includes('undo_payment')], [true, false]);
  await server.withTenant(mine, (client) =>
    client.query(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE state = 'pending' AND reverses_posting_id IS NOT NULL`));
  assert.equal((await detail()).owing.amount, '11500');
  assert.deepEqual(await voidDocument(server, null, mine, { kind: 'bill', id: bill, reason: 'paid by mistake' }, context), { id: bill });

  const other = randomUUID();
  await createDraft(server, mine, other, readFields({ supplier: 'Own Pocket', number: 'o2', date: '2027-04-01', lines })!, context);
  await approveDraft(server, null, mine, { id: other, revision: 1, supplyInfo: 'held' }, context);
  const second = randomUUID();
  assert.deepEqual(await payOther(server, null, mine, other, { ...asked, id: second, amount: '11500' }, who), { id: second });
  await server.withTenant(mine, (client) =>
    client.query(`UPDATE postings SET state = 'refused', refusal = 'UNBALANCED' WHERE id = (SELECT posting_id FROM bank_matches WHERE id = $1)`, [second]));
  const listed = (await server.withTenant(mine, (client) => listRefused(client, mine))).bookings.find(({ what }) => what.startsWith('Payment of bill o2'));
  assert.deepEqual([listed?.what, listed?.action], ['Payment of bill o2, Own Pocket', 'Record the payment on the bill again if it is still missing. Then mark this line as dealt with.']);
  const dropped = (await documentDetail(server, mine, 'bill', other, () => true))!;
  assert.deepEqual([dropped.owing.amount, dropped.payments], ['11500', []]);
  const again = { ...asked, amount: '11500' };
  assert.equal(await codeOf(payOther(server, null, mine, other, { ...again, id: second }, who)), 'payment_exists');
  const third = randomUUID();
  assert.deepEqual(await payOther(server, null, mine, other, { ...again, id: third }, who), { id: third });
  await server.withTenant(mine, (client) =>
    client.query(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE state = 'pending'`));
  const [{ key }] = await server.withTenant(mine, async (client) =>
    (await client.query(`SELECT external_id AS key FROM postings WHERE id = (SELECT posting_id FROM bank_matches WHERE id = $1)`,
      [third])).rows);
  const planned = await planReversal(server, mine, key);
  assert.ok('lines' in planned);
  const untake = () => undoOtherPayment(server, null, mine, { document: other, payment: third }, who);
  assert.deepEqual(await untake(), { id: third });
  await server.withTenant(mine, (client) =>
    client.query(`UPDATE postings SET state = 'conflicted' WHERE state = 'pending' AND kind = 'reversal'`));
  const reversals = () => server.withTenant(mine, async (client) =>
    (await client.query(`SELECT count(*)::int AS n FROM postings WHERE kind = 'reversal'`)).rows);
  const made = await reversals();
  assert.equal(await codeOf(untake()), 'conflicted');
  const saved = await saveReversal(server, mine, planned);
  assert.ok(typeof saved !== 'string');
  assert.equal(saved.refused[0]!.code, 'conflicted');
  assert.deepEqual(await reversals(), made);
});

test('tax that will not be claimed goes back to the line account, and holds the payment until that is undone', async () => {
  const bill = randomUUID();
  const lines = [{ account: '400', amount: '11500', taxCode: 'standard_purchase', tax: '1500' }];
  await createDraft(server, mine, bill, readFields({ supplier: 'No Paper', number: 'w1', date: '2027-04-01', lines })!, context);
  await approveDraft(server, null, mine, { id: bill, revision: 1, supplyInfo: 'not_held' }, context);
  const who = { by: { operator: 'Olive' }, now: context.now };
  const payment = { id: randomUUID(), date: '2027-04-02', account: '900', amount: '11500' };
  await payOther(server, null, mine, bill, payment, who);
  const book = () =>
    server.withTenant(mine, (client) => client.query("UPDATE postings SET state = 'booked', entry_id = id::text WHERE state = 'pending'"));
  await book();
  const open = () => server.withTenant(mine, async (client) =>
    (await duesWithin(client, mine, '2027-04-01', '2027-04-30')).filter((each) => each.documentId === bill));
  const [due] = await open();
  const asked = { id: randomUUID(), due: due!.id, reason: 'the supplier is gone' };
  const write = (change: object = {}, tenant = mine) => writeOffTax(server, null, tenant, bill, { ...asked, ...change }, who);
  const codeOf = async (answer: ReturnType<typeof write>) => {
    const result = await answer;
    return result && 'refused' in result ? result.refused[0]!.code : result;
  };
  const onPayment = async (id = bill, may: (permission: string) => boolean = () => true) => {
    const { payments, actions } = (await documentDetail(server, mine, 'bill', id, may))!;
    return { ...payments[0]!.writeOffs, actions: actions.filter((action) => action.includes('write_off')) };
  };
  const reader = (permission: string) => permission !== 'bills.tax.write_off';
  const tax = { line: 1, amount: { amount: '1500', currency: 'NZD' }, decimals: 2 };
  assert.deepEqual(await onPayment(), { writable: [{ ...tax, due: due!.id }], written: [], actions: ['write_off_tax'] });
  assert.deepEqual(await onPayment(bill, reader), { actions: [] });
  assert.equal(await codeOf(write({}, theirs)), undefined);
  assert.equal(await codeOf(writeOffTax(server, null, mine, randomUUID(), asked, who)), undefined);
  assert.equal(await codeOf(writeOffTax(server, null, mine, bill, asked, { ...who, lockedThrough: '2027-04-02' })), 'period_locked');
  assert.deepEqual(await write(), { id: asked.id });
  assert.deepEqual(await write(), { id: asked.id });
  assert.equal(await codeOf(undoWriteOff(server, null, mine, { document: bill, writeOff: asked.id }, who)), 'not_booked');
  const stored = { ...tax, id: asked.id, day: '2027-04-02', reason: asked.reason, refusal: null, undoable: false };
  const standing = { ...stored, booked: 'booked' };
  assert.deepEqual(await onPayment(), { writable: [], written: [{ ...stored, booked: 'pending' }], actions: [] });
  assert.equal(await codeOf(write({ reason: 'another' })), 'write_off_exists');
  assert.equal(await codeOf(write({ due: randomUUID() })), 'write_off_exists');
  assert.equal(await codeOf(writeOffTax(server, null, mine, randomUUID(), asked, who)), 'write_off_exists');
  assert.equal(await codeOf(write({ id: randomUUID() })), 'written_off');
  assert.deepEqual(await open(), []);
  const entry = await server.withTenant(mine, async (client) =>
    (await client.query<{ entry: string }>(
      `SELECT string_agg(c.code || ' ' || l.side || ' ' || l.amount, ', ' ORDER BY l.position) AS entry
       FROM tax_write_offs w JOIN posting_lines l ON l.posting_id = w.posting_id JOIN accounts c ON c.id = l.account_id
       WHERE w.id = $1`, [asked.id])).rows[0]!.entry);
  assert.equal(entry, '400 debit 1500, 821 credit 1500');
  const net = await server.withTenant(mine, async (client) =>
    (await client.query<{ code: string; debit: string }>(
      `SELECT c.code, sum(CASE l.side WHEN 'debit' THEN l.amount ELSE -l.amount END)::text AS debit
       FROM posting_lines l JOIN accounts c ON c.id = l.account_id
       WHERE l.posting_id IN (SELECT posting_id FROM bank_matches WHERE id = $1
         UNION SELECT posting_id FROM tax_write_offs WHERE id = $2
         UNION SELECT id FROM postings WHERE external_id = $3)
       GROUP BY c.code ORDER BY c.code`, [payment.id, asked.id, `acc:bill/${bill}/1`])).rows);
  assert.deepEqual(net.map(({ code, debit }) => [code, debit]), [
    ['400', '11500'], ['800', '0'], ['820', '0'], ['821', '0'], ['900', '-11500'],
  ]);

  const offered = async () => (await documentDetail(server, mine, 'bill', bill, () => true))!.actions.includes('undo_payment');
  assert.equal(await offered(), false);
  const unpay = () => undoOtherPayment(server, null, mine, { document: bill, payment: payment.id }, who);
  await book();
  const held = await unpay();
  assert.deepEqual(held && 'refused' in held && [held.refused[0].code, held.refused[0].value], ['written_off', asked.id]);
  const closed = { document: bill, writeOff: asked.id, lockedThrough: '2027-04-02' };
  assert.equal(await codeOf(undoWriteOff(server, null, mine, closed, who)), 'period_locked');
  const voiding = await voidDocument(server, null, mine, { kind: 'bill', id: bill, reason: 'entered twice' }, context);
  assert.equal('refused' in voiding! && voiding.refused[0]!.code, 'bill_paid');
  const shownNow = { ...standing, undoable: true };
  assert.deepEqual((await onPayment()).written, [shownNow]);
  assert.deepEqual((await onPayment()).actions, ['undo_write_off']);
  assert.deepEqual(await onPayment(bill, reader), { writable: [], written: [standing], actions: [] });
  const unwrite = () => undoWriteOff(server, null, mine, { document: bill, writeOff: asked.id }, who);
  const elsewhere = [{ tenant: theirs, document: bill }, { tenant: mine, document: randomUUID() }];
  for (const { tenant, document } of elsewhere) {
    assert.equal(await undoWriteOff(server, null, tenant, { document, writeOff: asked.id }, who), undefined);
  }
  assert.deepEqual(await unwrite(), { id: asked.id });
  assert.deepEqual(await unwrite(), { id: asked.id });
  assert.deepEqual(await onPayment(), { writable: [], written: [{ ...standing, undoing: true }], actions: [] });
  assert.equal(await codeOf(write({ id: randomUUID() })), 'not_booked');
  assert.deepEqual(await open(), []);
  const waiting = await unpay();
  assert.equal(waiting && 'refused' in waiting && waiting.refused[0].code, 'written_off');
  assert.equal(await offered(), false);
  await book();
  assert.equal(await offered(), true);
  assert.equal((await open()).length, 1);
  assert.deepEqual((await onPayment()).written, []);
  assert.equal(await codeOf(write()), 'write_off_exists');
  const history = (await documentDetail(server, mine, 'bill', bill, () => true))!.history;
  assert.deepEqual(history.filter(({ what }) => what.startsWith('tax_')).map(({ what, amount }) => [what, amount?.amount]), [
    ['tax_written_off', '1500'], ['tax_write_off_undone', '1500'],
  ]);
  const late = { ...who, lockedThrough: '2027-04-02', bookOn: '2027-04-03' };
  const later = randomUUID();
  assert.deepEqual(await writeOffTax(server, null, mine, bill, { ...asked, id: later }, late), { id: later });
  const booked = await server.withTenant(mine, async (client) =>
    (await client.query<{ on: string; day: string }>(
      `SELECT p.posting_date::text AS on, p.true_date::text AS day FROM tax_write_offs w
       JOIN postings p ON p.tenant_id = w.tenant_id AND p.id = w.posting_id WHERE w.id = $1`, [later])).rows);
  assert.deepEqual(booked, [{ on: '2027-04-03', day: '2027-04-02' }]);
  await book();
  assert.deepEqual(await undoWriteOff(server, null, mine, { document: bill, writeOff: later }, who), { id: later });
  await book();
  const last = randomUUID();
  assert.deepEqual(await write({ id: last }), { id: last });
  await book();
  assert.deepEqual(await undoWriteOff(server, null, mine, { document: bill, writeOff: last }, who), { id: last });
  await server.withTenant(mine, (client) =>
    client.query(`UPDATE postings SET state = 'refused', refusal = 'PERIOD_LOCKED' WHERE state = 'pending' AND kind = 'reversal'`));
  assert.deepEqual((await onPayment()).written, [{ ...standing, id: last, undoable: true }]);
  assert.deepEqual(await undoWriteOff(server, null, mine, { document: bill, writeOff: last }, who), { id: last });
  await book();
  const dropped = randomUUID();
  assert.deepEqual(await write({ id: dropped }), { id: dropped });
  await server.withTenant(mine, (client) =>
    client.query(`UPDATE postings SET state = 'refused', refusal = 'UNBALANCED'
      WHERE id = (SELECT posting_id FROM tax_write_offs WHERE id = $1)`, [dropped]));
  assert.equal((await open()).length, 1);
  assert.deepEqual(await onPayment(), {
    writable: [{ ...tax, due: due!.id }],
    written: [{ ...stored, id: dropped, booked: 'not_booked', refusal: 'UNBALANCED' }],
    actions: ['write_off_tax'],
  });
  assert.equal(await codeOf(write({ id: dropped })), 'write_off_exists');
  assert.deepEqual(await undoWriteOff(server, null, mine, { document: bill, writeOff: dropped }, who), { id: dropped });
  assert.deepEqual(await unpay(), { id: payment.id });
  await book();
  assert.deepEqual(await onPayment(), { actions: [] });
  assert.equal(await codeOf(write({ id: randomUUID() })), 'no_tax');

  const other = randomUUID();
  await createDraft(server, mine, other, readFields({ supplier: 'No Paper Either', number: 'w2', date: '2027-04-01', lines })!, context);
  assert.deepEqual(await approveDraft(server, null, mine, { id: other, revision: 1, supplyInfo: 'not_held' }, context), { id: other });
  await payOther(server, null, mine, other, { ...payment, id: randomUUID() }, who);
  await book();
  const [unclaimed] = await server.withTenant(mine, async (client) =>
    (await duesWithin(client, mine, '2027-04-01', '2027-04-30')).filter((each) => each.documentId === other));
  const give = () => codeOf(writeOffTax(server, null, mine, other, { ...asked, id: randomUUID(), due: unclaimed!.id }, who));
  await give();
  await server.withTenant(mine, (client) =>
    client.query(`UPDATE postings SET state = 'refused', refusal = 'UNBALANCED' WHERE state = 'pending' AND kind = 'tax_writeoff'`));
  assert.equal((await onPayment(other)).written!.length, 1);
  const stillListed = () => server.withTenant(mine, async (client) =>
    (await listRefused(client, mine)).bookings.filter(({ key }) => key.startsWith(`acc:writeoff/${unclaimed!.id}/`)).length);
  assert.equal(await stillListed(), 1);
  const takenBack = randomUUID();
  await server.withTenant(mine, (client) =>
    client.query(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, reverses_posting_id)
      SELECT tenant_id, $2, 'reversal', 'taken back/' || id, due_date, posting_id FROM tax_dues WHERE id = $1`, [unclaimed!.id, takenBack]));
  assert.equal(await stillListed(), 0);
  await server.withTenant(mine, (client) =>
    client.query(`UPDATE postings SET state = 'refused', refusal = 'UNBALANCED' WHERE id = $1`, [takenBack]));
  assert.equal(await stillListed(), 1);
  await server.withTenant(mine, async (client) => {
    await client.query(`INSERT INTO supply_information (tenant_id, document_id, held_on) VALUES ($1, $2, '2027-04-02')`, [mine, other]);
  });
  assert.equal(await give(), 'held_already');
  assert.equal(await stillListed(), 0);
  assert.deepEqual(await onPayment(other), { actions: [] });
  await server.withTenant(mine, async (client) => {
    const filed = randomUUID();
    await client.query(`INSERT INTO tax_returns (tenant_id, id, registration_id, period_start, period_end, state)
      VALUES ($1, $2, $1, '2027-04-01', '2027-04-30', 'external')`, [mine, filed]);
    await takeDues(client, mine, filed, [unclaimed!.id], {});
  });
  assert.equal(await give(), 'claimed');
  assert.deepEqual(await onPayment(other), { actions: [] });

  const kept = randomUUID();
  await createDraft(server, mine, kept, readFields({ supplier: 'No Paper Yet', number: 'w3', date: '2027-04-01', lines })!, context);
  await approveDraft(server, null, mine, { id: kept, revision: 1, supplyInfo: 'not_held' }, context);
  const paid = { ...payment, id: randomUUID() };
  await payOther(server, null, mine, kept, paid, who);
  await book();
  const [unpaid] = await server.withTenant(mine, async (client) =>
    (await duesWithin(client, mine, '2027-04-01', '2027-04-30')).filter((each) => each.documentId === kept));
  const given = randomUUID();
  await writeOffTax(server, null, mine, kept, { ...asked, id: given, due: unpaid!.id }, who);
  await book();
  const takeBack = () => undoWriteOff(server, null, mine, { document: kept, writeOff: given }, who);
  assert.deepEqual(await takeBack(), { id: given });
  await server.withTenant(mine, (client) =>
    client.query(`UPDATE postings SET state = 'conflicted' WHERE state = 'pending' AND kind = 'reversal'`));
  assert.equal(await codeOf(takeBack()), 'conflicted');
  assert.deepEqual((await onPayment(kept)).written!.map(({ id, booked, undoable }) => [id, booked, undoable]), [[given, 'booked', false]]);
  assert.deepEqual(await writeOffTax(server, null, mine, kept, { ...asked, id: given, due: unpaid!.id }, who), { id: given });
  assert.equal(await codeOf(undoOtherPayment(server, null, mine, { document: kept, payment: paid.id }, who)), 'written_off');

  const stuck = randomUUID();
  await createDraft(server, mine, stuck, readFields({ supplier: 'No Paper Yet', number: 'w4', date: '2027-04-01', lines })!, context);
  const own = { id: stuck, revision: 1, supplyInfo: 'not_held' as const, anyway: 'a bill of its own' };
  assert.deepEqual(await approveDraft(server, null, mine, own, context), { id: stuck });
  const disputed = { ...payment, id: randomUUID() };
  await payOther(server, null, mine, stuck, disputed, who);
  await book();
  const [stillPaid] = await server.withTenant(mine, async (client) =>
    (await duesWithin(client, mine, '2027-04-01', '2027-04-30')).filter((each) => each.documentId === stuck));
  await undoOtherPayment(server, null, mine, { document: stuck, payment: disputed.id }, who);
  await server.withTenant(mine, (client) =>
    client.query(`UPDATE postings SET state = 'conflicted' WHERE state = 'pending' AND kind = 'reversal'`));
  const claim = { ...asked, id: randomUUID(), due: stillPaid!.id };
  assert.deepEqual(await writeOffTax(server, null, mine, stuck, claim, who), { id: claim.id });
  await server.withTenant(mine, (client) =>
    client.query(`UPDATE postings SET state = 'conflicted', refusal = 'CONFLICT' WHERE state = 'pending' AND kind = 'tax_writeoff'`));
  assert.deepEqual((await onPayment(stuck)).written!.map(({ id, booked, refusal, undoable }) => [id, booked, refusal, undoable]),
    [[claim.id, 'not_booked', 'CONFLICT', false]]);
  assert.equal((await onPayment(stuck)).written![0]!.conflicted, true);
  assert.equal(await codeOf(writeOffTax(server, null, mine, stuck, { ...claim, id: randomUUID() }, who)), 'written_off');
  assert.equal(await codeOf(undoWriteOff(server, null, mine, { document: stuck, writeOff: claim.id }, who)), 'not_booked');
  const supply = async () => (await documentDetail(server, mine, 'bill', bill, () => true))!.taxInvoice;
  assert.equal(await supply(), undefined);
  await recordSupplyInfo(server, mine, { document: bill, heldOn: '2026-12-01', ...who });
  assert.deepEqual(await supply(), { heldOn: '2026-12-01' });
  await withdrawSupplyInfo(server, mine, { document: bill, ...who });
  assert.equal(await supply(), undefined);
  await recordSupplyInfo(server, mine, { document: bill, heldOn: '2026-11-02', ...who });
  assert.deepEqual(await supply(), { heldOn: '2026-11-02' });
  const entered = randomUUID();
  await createDraft(server, mine, entered, readFields({ supplier: 'With Paper', number: 'w5', date: '2027-04-01', lines })!, context);
  await approveDraft(server, null, mine, { id: entered, revision: 1, supplyInfo: 'held' }, context);
  assert.deepEqual((await documentDetail(server, mine, 'bill', entered, () => true))!.taxInvoice, { heldOn: null });
});

test('a supplier credit takes the unpaid part of a bill, so later payments claim the tax that is left', async () => {
  const who = { by: { operator: 'Olive' }, now: context.now };
  const lines = [{ account: '400', amount: '11500', taxCode: 'standard_purchase', tax: '1500' }];
  const approved = async (supplier: string, number: string) => {
    const id = randomUUID();
    await createDraft(server, mine, id, readFields({ supplier, number, date: '2027-04-01', lines })!, context);
    assert.deepEqual(await approveDraft(server, null, mine, { id, revision: 1, supplyInfo: 'held', anyway: 'a bill of its own' }, context), { id });
    return id;
  };
  const [bill, second, another] = [await approved('Credit Giver', 'c1'), await approved('Credit Giver', 'c2'), await approved('Another Giver', 'c1')];
  const unheld = await approved('Credit Giver', 'c3');
  const pay = (amount: string) => payOther(server, null, mine, bill, { id: randomUUID(), date: '2027-04-02', account: '900', amount }, who);
  await pay('5750');
  const note = { id: randomUUID(), number: 'CR-1', date: '2027-04-02', reason: 'Returned', lines: [{ line: 1, gross: '2300' }] };
  const add = (document: string, change: Partial<typeof note> = {}, tenant = mine) =>
    addCredit(server, tenant, 'bill', document, { ...note, ...change }, who);
  const codeOf = async (answer: ReturnType<typeof add> | ReturnType<typeof planCredit>) => {
    const result = await answer;
    return result && typeof result !== 'string' && 'refused' in result ? [result.refused[0].code, result.refused[0].value] : result;
  };
  assert.equal(await add(bill, {}, theirs), undefined);
  assert.equal(await addCredit(server, mine, 'invoice', bill, note, who), undefined);
  assert.equal(await planCredit(server, theirs, 'bill', bill, note, who), undefined);
  assert.deepEqual(await codeOf(add(bill, { lines: [{ line: 1, gross: '11501' }] })), ['credit_amount', '11500']);
  const planned = await planCredit(server, mine, 'bill', bill, note, who);
  assert.ok(planned && !('refused' in planned));
  assert.deepEqual(planned.entries.map(({ account, side, amount }) => `${side} ${account.code} ${amount.amount}`), [
    'debit 800 2300', 'credit 400 2000', 'credit 820 300',
  ]);
  assert.equal(await add(bill), 'saved');
  assert.equal(await add(bill), 'unchanged');
  assert.deepEqual(await codeOf(add(bill, { reason: 'Damaged' })), ['credit_exists', undefined]);
  const sql = (text: string, value: string) => server.withTenant(mine, (client) => client.query(text, [value]));
  const fresh = { id: randomUUID(), number: 'CR-9' };
  await sql(`UPDATE postings SET state = 'refused', refusal = 'UNBALANCED' WHERE external_id = $1`, `acc:bill/${unheld}/1`);
  assert.deepEqual(await codeOf(add(unheld, fresh)), ['entry_refused', undefined]);
  const shut = (await documentDetail(server, mine, 'bill', unheld, () => true))!;
  assert.deepEqual(shut.actions, ['void', 'add_file']);
  assert.equal(shut.setOffs, undefined);
  const money = { id: randomUUID(), date: '2027-04-02', account: '900', amount: '100' };
  await command('bank import --account 100 --save', 'Date,Amount,Payee\n03/12/2026,-1.00,Books do not hold');
  const line = await server.withTenant(mine, async (client) => (await client.query<{ id: string }>(
    "SELECT line_id AS id FROM bank_line_versions WHERE description = 'Books do not hold'")).rows[0]!.id);
  for (const answer of [
    await payOther(server, null, mine, unheld, money, who),
    await setOff(server, null, mine, bill, { id: randomUUID(), from: unheld, date: money.date, amount: '100' }, who),
    await setOff(server, null, mine, unheld, { id: randomUUID(), from: bill, date: money.date, amount: '100' }, who),
    await saveCoding(server, mine, line, [{ document: unheld, amount: '-1.00' }], { ...who, maxAgeDays: 4 }),
    await recordSupplyInfo(server, mine, { document: unheld, heldOn: '2026-12-01', ...who }),
    await withdrawSupplyInfo(server, mine, { document: unheld, ...who }),
  ]) {
    assert.deepEqual(answer && 'refused' in answer && answer.refused.map(({ code, message }) => [code, message]),
      [['entry_refused', 'the books do not hold this bill: see how its booking stands']]);
  }
  const again = { id: randomUUID(), number: ' cr-1' };
  assert.deepEqual(await codeOf(add(second, again)), ['credit_number', undefined]);
  assert.equal(await add(another, again), 'saved');
  const late = { ...who, lockedThrough: '2027-04-02' };
  const held = { ...note, id: randomUUID(), number: 'CR-3' };
  const moved = await planCredit(server, mine, 'bill', second, held, late);
  assert.ok(moved && !('refused' in moved));
  assert.equal(moved.moved?.bookedOn, '2027-04-03');
  assert.deepEqual(await codeOf(addCredit(server, mine, 'bill', second, held, late)), ['period_locked', '2027-04-03']);
  assert.equal(await addCredit(server, mine, 'bill', second, held, { ...late, bookOn: '2027-04-03' }), 'saved');
  const booked = await server.withTenant(mine, async (client) =>
    (await client.query<{ on: string; of: string }>(
      'SELECT p.posting_date::text AS on, p.true_date::text AS of FROM credit_notes n JOIN postings p ON p.tenant_id = n.tenant_id AND p.id = n.posting_id WHERE n.id = $1',
      [held.id])).rows);
  assert.deepEqual(booked, [{ on: '2027-04-03', of: '2027-04-02' }]);
  assert.deepEqual(await codeOf(add(bill, { id: randomUUID(), number: 'CR-2', lines: [{ line: 1, gross: '9201' }] })), ['credit_amount', '9200']);
  await pay('3450');
  const claimed = await server.withTenant(mine, async (client) =>
    (await client.query<{ tax: string }>(
      'SELECT x.tax::text FROM tax_dues x JOIN tax_rows t ON t.tenant_id = x.tenant_id AND t.id = x.tax_row_id WHERE t.document_id = $1 ORDER BY x.tax',
      [bill])).rows.map(({ tax }) => tax));
  assert.deepEqual(claimed, ['450', '750']);
  const detail = (id: string) => documentDetail(server, mine, 'bill', id, () => true);
  const paid = (await detail(bill))!;
  assert.deepEqual([paid.owing.amount, paid.credits.map(({ amount }) => amount.amount), paid.actions.includes('credit')], ['0', ['2300'], true]);

  const voiding = () => voidDocument(server, null, mine, { kind: 'bill', id: another, reason: 'entered twice' }, context);
  const refused = await voiding();
  assert.equal(refused && 'refused' in refused && refused.refused[0].code, 'bill_credited');
  const credited = (await detail(another))!;
  assert.deepEqual([credited.actions.includes('void'), credited.actions.includes('credit'), credited.owing.amount], [false, true, '9200']);
  await server.withTenant(mine, (client) => client.query(
    `UPDATE postings SET state = 'refused', refusal = 'UNBALANCED' WHERE id = (SELECT posting_id FROM credit_notes WHERE document_id = $1)`, [another]));
  const said = (await server.withTenant(mine, (client) => listRefused(client, mine))).bookings.map(({ what }) => what);
  assert.ok(said.includes('Credit note on bill c1, Another Giver'));
  await server.withTenant(mine, (client) =>
    client.query("UPDATE postings SET state = 'booked', entry_id = id::text WHERE external_id = $1", [`acc:bill/${another}/1`]));
  assert.deepEqual(await voiding(), { id: another });
  assert.equal(await codeOf(add(another, { id: randomUUID() })), undefined);

  const sent = await approved('Late Poster', 'c4');
  await payOther(server, null, mine, sent, { id: randomUUID(), date: '2027-04-02', account: '900', amount: '11500' }, who);
  await sql(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE state = 'pending' AND tenant_id = $1`, mine);
  const posted = { ...note, id: randomUUID(), number: 'CR-4', date: '2027-04-01', received: '2027-04-02' };
  const receive = (change: { received?: string } = {}) => addCredit(server, mine, 'bill', sent, { ...posted, ...change }, who);
  const closed = { ...who, lockedThrough: '2027-04-01' };
  const foreseen = await planCredit(server, mine, 'bill', sent, posted, closed);
  assert.ok(foreseen && !('refused' in foreseen) && !foreseen.moved);
  assert.equal(await addCredit(server, mine, 'bill', sent, posted, closed), 'saved');
  assert.equal(await receive(), 'unchanged');
  assert.deepEqual(await codeOf(receive({ received: undefined })), ['credit_exists', undefined]);
  assert.deepEqual((await sql(
    `SELECT p.posting_date::text AS booked, x.due_date::text AS due, x.tax::text FROM credit_notes n
     JOIN postings p ON p.tenant_id = n.tenant_id AND p.id = n.posting_id
     JOIN tax_dues x ON x.tenant_id = p.tenant_id AND x.posting_id = p.id WHERE n.id = $1`, posted.id)).rows,
    [{ booked: '2027-04-02', due: '2027-04-02', tax: '300' }]);
  assert.deepEqual((await detail(sent))!.credits.map(({ date, received }) => [date, received]), [['2027-04-01', '2027-04-02']]);
});

test('a credit of money paid on a bill gives back the tax claimed beyond what is left, and the refund claims nothing', async () => {
  const who = { by: { operator: 'Olive' }, now: context.now, maxAgeDays: 4 };
  const book = () => server.withTenant(mine, (client) =>
    client.query("UPDATE postings SET state = 'booked', entry_id = id::text WHERE state = 'pending'"));
  const paidBill = async (number: string, amount: string, supplyInfo: 'held' | 'not_held' = 'held') => {
    const id = randomUUID();
    const lines = [{ account: '400', amount: '115000', taxCode: 'standard_purchase', tax: '15000' }];
    await createDraft(server, mine, id, readFields({ supplier: 'Paid Then Credited', number, date: '2027-04-01', lines })!, context);
    await approveDraft(server, null, mine, { id, revision: 1, supplyInfo, anyway: 'a bill of its own' }, context);
    const payment = { id: randomUUID(), date: '2027-04-02', account: '900', amount };
    await payOther(server, null, mine, id, payment, who);
    await book();
    return { id, payment: payment.id };
  };
  const credit = async (bill: string, number: string, gross: string) => {
    const note = { id: randomUUID(), number, date: '2027-04-02', reason: 'Returned', lines: [{ line: 1, gross }] };
    assert.equal(await addCredit(server, mine, 'bill', bill, note, who), 'saved');
    await book();
  };
  const dues = async (bill: string) =>
    (await server.withTenant(mine, (client) => duesWithin(client, mine, '2027-04-01', '2027-04-30')))
      .filter((each) => each.documentId === bill)
      .map(({ code, gross, tax }) => `${code} ${gross} ${tax}`)
      .sort();
  const pending = async () => summed(await server.withTenant(mine, (client) => unpaidTax(client, mine, '2027-04-30')));
  const refund = async (bill: string, amount: string) => {
    await command('bank import --account 100 --save', `Date,Amount,Payee\n01/12/2026,${amount},Refund of ${bill}`);
    const line = await server.withTenant(mine, async (client) => (await client.query<{ id: string }>(
      'SELECT line_id AS id FROM bank_line_versions WHERE description = $1', [`Refund of ${bill}`])).rows[0]!.id);
    const saved = await saveCoding(server, mine, line, [{ document: bill, amount }], who);
    assert.ok('key' in saved, JSON.stringify(saved));
    await book();
  };

  const two = randomUUID();
  const lines = [0, 1].map(() => ({ account: '400', amount: '115000', taxCode: 'standard_purchase', tax: '15000' }));
  await createDraft(server, mine, two, readFields({ supplier: 'Paid Then Credited', number: 'p0', date: '2027-04-01', lines })!, context);
  await approveDraft(server, null, mine, { id: two, revision: 1, supplyInfo: 'held', anyway: 'a bill of its own' }, context);
  const listed = async () => (await server.withTenant(mine, (client) => unpaidTax(client, mine, '2027-04-30')))
    .filter((each) => each.id === two)
    .map(({ kind, number, tax }) => [kind, number, tax]);
  assert.deepEqual(await listed(), [['bill', 'p0', -30000n]]);
  const settle = async (amount: string) => {
    const id = randomUUID();
    await payOther(server, null, mine, two, { id, date: '2027-04-02', account: '900', amount }, who);
    await book();
    return id;
  };
  const first = await settle('46000');
  await credit(two, 'PC-0A', '92000');
  const middle = await settle('23000');
  await credit(two, 'PC-0', '11500');
  const spread = ['input_adjustment 1500 1500', 'standard_purchase 11500 1500', ...Array<string>(3).fill('standard_purchase 23000 3000')];
  assert.deepEqual(await dues(two), spread);
  const unhold = async () => {
    const answer = await withdrawSupplyInfo(server, mine, { document: two, by: who.by, now: who.now });
    return answer && 'refused' in answer ? answer.refused[0].code : 'done';
  };
  assert.deepEqual([await unhold(), await unhold()], ['credited', 'credited']);
  const last = await settle('57500');
  assert.deepEqual(await dues(two), [...spread, 'standard_purchase 57500 7500']);
  assert.deepEqual(await listed(), []);
  const back = async (payment: string) => {
    const answer = await undoOtherPayment(server, null, mine, { document: two, payment }, who);
    return answer && 'refused' in answer ? answer.refused[0]!.code : 'undone';
  };
  assert.deepEqual([await back(first), await back(middle), await back(last)], ['credit_adjusted', 'undone', 'undone']);
  await book();
  const { payments, credits } = (await documentDetail(server, mine, 'bill', two, () => true))!;
  assert.deepEqual(payments.find(({ id }) => id === first)!.adjustedBy?.number, 'PC-0');
  for (const { id } of [...credits].reverse()) {
    assert.deepEqual(await undoCredit(server, null, mine, 'bill', { document: two, credit: id }, who), { id });
    await book();
  }
  assert.equal(await back(first), 'undone');
  await book();
  const net = (await dues(two)).map((due) => due.split(' ').slice(1).map(BigInt));
  assert.deepEqual([0, 1].map((column) => net.reduce((sum, due) => sum + due[column]!, 0n)), [0n, 0n]);

  const both = randomUUID();
  await createDraft(server, mine, both, readFields({ supplier: 'Paid Then Credited', number: 'p-two', date: '2027-04-01', lines })!, context);
  await approveDraft(server, null, mine, { id: both, revision: 1, supplyInfo: 'held', anyway: 'a bill of its own' }, context);
  await payOther(server, null, mine, both, { id: randomUUID(), date: '2027-04-02', account: '900', amount: '155000' }, who);
  await book();
  await credit(both, 'PC-TWO', '115000');
  assert.equal((await dues(both)).length, 4);
  await refund(both, '400.00');

  const held = randomUUID();
  const untaxed = { account: '400', amount: '115000', taxCode: 'zero_purchase', tax: '0' };
  await createDraft(server, mine, held, readFields({ supplier: 'Paid Then Credited', number: 'p-zero', date: '2027-04-01', lines: [untaxed, lines[1]!] })!, context);
  await approveDraft(server, null, mine, { id: held, revision: 1, supplyInfo: 'not_held', anyway: 'a bill of its own' }, context);
  await payOther(server, null, mine, held, { id: randomUUID(), date: '2027-04-02', account: '900', amount: '115000' }, who);
  await book();
  await credit(held, 'PC-ZERO', '115000');
  assert.deepEqual(await dues(held), ['standard_purchase 57500 7500', 'standard_purchase 57500 7500', 'zero_purchase 57500 0']);
  assert.ok((await server.withTenant(mine, (client) => duesWithin(client, mine, '2027-04-01', '2027-04-30')))
    .every((each) => each.documentId !== held || each.supplyInfo !== 'held'));
  const movedTax = (await documentDetail(server, mine, 'bill', held, () => true))!.credits[0]!.writeOffs!;
  assert.deepEqual(movedTax.writable.map(({ line, amount }) => [line, amount.amount]), [[2, '7500']]);

  const meanwhileIn = (meanwhile: () => Promise<void>) => ({
    withTenant: <T>(tenant: string, work: (client: pg.PoolClient) => Promise<T>) =>
      server.withTenant(tenant, async (client) => {
        await meanwhile();
        return work(client);
      }),
  }) as Database;
  const overlapping = async (number: string) => {
    const id = randomUUID();
    const standard = { account: '400', amount: '57500', taxCode: 'standard_purchase', tax: '7500' };
    const all = [{ ...untaxed, amount: '57500' }, standard, standard];
    await createDraft(server, mine, id, readFields({ supplier: 'Paid Then Credited', number, date: '2027-04-01', lines: all })!, context);
    await approveDraft(server, null, mine, { id, revision: 1, supplyInfo: 'held', anyway: 'a bill of its own' }, context);
    const pay = async (database: Database, amount: string) => {
      const payment = { id: randomUUID(), date: '2027-04-02', account: '900', amount };
      assert.deepEqual(await payOther(database, null, mine, id, payment, who), { id: payment.id });
      await book();
      return payment.id;
    };
    const lines = [{ line: 1, gross: '57500' }, { line: 2, gross: '5750' }];
    const note = { id: randomUUID(), number: `PC-${number}`, date: '2027-04-02', reason: 'Returned', lines };
    const creditIn = async (database: Database) => {
      assert.equal(await addCredit(database, mine, 'bill', id, note, who), 'saved');
      await book();
    };
    const unpay = async (payment: string) => {
      const answer = await undoOtherPayment(server, null, mine, { document: id, payment }, who);
      return answer && 'refused' in answer ? answer.refused[0].code : 'undone';
    };
    return { pay, creditIn, unpay };
  };

  const overtaken = await overlapping('p-first');
  let inside = '';
  await overtaken.creditIn(meanwhileIn(async () => void (inside = await overtaken.pay(server, '86250'))));
  assert.equal(await overtaken.unpay(inside), 'credit_adjusted');

  const later = await overlapping('p-later');
  await later.pay(server, '86250');
  const across = await later.pay(meanwhileIn(() => later.creditIn(server)), '10000');
  assert.equal(await later.unpay(across), 'undone');

  const part = await paidBill('p1', '40000');
  await credit(part.id, 'PC-1', '23000');
  await payOther(server, null, mine, part.id, { id: randomUUID(), date: '2027-04-02', account: '900', amount: '52000' }, who);
  await book();
  assert.deepEqual(await dues(part.id), ['standard_purchase 40000 5217', 'standard_purchase 52000 6783']);

  const most = await paidBill('p2', '100000');
  const before = await pending();
  await credit(most.id, 'PC-2', '23000');
  assert.equal((await pending()) - before, 3000n - 1043n);
  const posted = await server.withTenant(mine, async (client) => (await client.query<{ entry: string }>(
    `SELECT string_agg(coalesce(c.role, c.code) || ' ' || l.side || ' ' || l.amount, ', ' ORDER BY l.position) AS entry
     FROM credit_notes n JOIN posting_lines l ON l.posting_id = n.posting_id JOIN accounts c ON c.id = l.account_id
     WHERE n.document_id = $1`, [most.id])).rows[0]!.entry);
  assert.equal(posted, 'payable debit 23000, 400 credit 20000, tax_pending credit 3000, tax_pending debit 1043, tax credit 1043');
  const claimed = ['input_adjustment 1043 1043', 'standard_purchase 100000 13043'];
  assert.deepEqual(await dues(most.id), claimed);
  const offered = (await documentDetail(server, mine, 'bill', most.id, () => true))!.actions;
  assert.equal(offered.includes('undo_payment'), false);
  await refund(most.id, '80.00');
  assert.deepEqual(await dues(most.id), claimed);
  const undone = await undoOtherPayment(server, null, mine, { document: most.id, payment: most.payment }, who);
  assert.equal(undone && 'refused' in undone && undone.refused[0].code, 'credit_adjusted');
  assert.equal((await documentDetail(server, mine, 'bill', most.id, () => true))!.owing.amount, '0');
  const coded = await paidBill('p8', '1');
  await refund(coded.id, '-999.99');
  await credit(coded.id, 'PC-8', '23000');
  const { key } = await server.withTenant(mine, async (client) => (await client.query<{ key: string }>(
    `SELECT p.external_id AS key FROM bank_matches m JOIN postings p ON p.id = m.posting_id
     JOIN allocations a ON a.match_id = m.id WHERE a.document_id = $1`, [coded.id])).rows[0]!);
  const original = await planReversal(server, mine, key);
  assert.ok('id' in original, JSON.stringify(original));
  const reversed = await saveReversal(server, mine, original);
  assert.equal(typeof reversed === 'object' && reversed.refused[0]!.code, 'credit_adjusted');

  const lost = await paidBill('p5', '115000');
  const returned = { id: randomUUID(), number: 'PC-6', date: '2027-04-02', reason: 'Returned', lines: [{ line: 1, gross: '23000' }] };
  assert.equal(await addCredit(server, mine, 'bill', lost.id, returned, who), 'saved');
  await server.withTenant(mine, (client) => client.query(
    `UPDATE postings SET state = 'refused', refusal = 'UNBALANCED' WHERE id = (SELECT posting_id FROM credit_notes WHERE document_id = $1)`, [lost.id]));
  const again = (await documentDetail(server, mine, 'bill', lost.id, () => true))!.actions;
  assert.equal(again.includes('undo_payment'), true);

  const disputed = await paidBill('p7', '100000');
  const other = { id: randomUUID(), number: 'PC-7', date: '2027-04-02', reason: 'Returned', lines: [{ line: 1, gross: '23000' }] };
  assert.equal(await addCredit(server, mine, 'bill', disputed.id, other, who), 'saved');
  await server.withTenant(mine, (client) => client.query(
    `UPDATE postings SET state = 'conflicted' WHERE id = (SELECT posting_id FROM credit_notes WHERE document_id = $1)`, [disputed.id]));
  const [left] = await server.withTenant(mine, (client) => openDocuments(client, mine, [{ document: disputed.id, amount: '15000' }]));
  assert.equal(left!.lines[0]!.dueTax, 13043n);

  const rejected = await paidBill('p9', '1');
  const bounced = { id: randomUUID(), date: '2027-04-02', account: '900', amount: '99999' };
  await payOther(server, null, mine, rejected.id, bounced, who);
  const waiting = { id: randomUUID(), number: 'PC-9', date: '2027-04-02', reason: 'Returned', lines: [{ line: 1, gross: '23000' }] };
  const early = await addCredit(server, mine, 'bill', rejected.id, waiting, who);
  assert.equal(typeof early === 'object' && early.refused[0]!.code, 'not_booked');
  await server.withTenant(mine, (client) => client.query(
    `UPDATE postings SET state = 'refused', refusal = 'UNBALANCED' WHERE state = 'pending' AND kind = 'paid_other'`));
  await payOther(server, null, mine, rejected.id, { ...bounced, id: randomUUID() }, who);
  await book();
  assert.equal(await addCredit(server, mine, 'bill', rejected.id, waiting, who), 'saved');

  const shut = await paidBill('p10', '100000');
  const late = { id: randomUUID(), number: 'PC-10', date: '2027-04-02', reason: 'Returned', lines: [{ line: 1, gross: '23000' }] };
  const moved = { ...who, lockedThrough: '2027-04-30', bookOn: '2027-05-01' };
  assert.equal(await addCredit(server, mine, 'bill', shut.id, late, moved), 'saved');
  await book();
  assert.deepEqual(await dues(shut.id), ['input_adjustment 1043 1043', 'standard_purchase 100000 13043']);

  const unclaimed = await paidBill('p4', '115000', 'not_held');
  const note = { id: randomUUID(), number: 'PC-5', date: '2027-04-02', reason: 'Returned', lines: [{ line: 1, gross: '23000' }] };
  const open = await server.withTenant(mine, (client) => duesWithin(client, mine, '2027-04-01', '2027-04-30'));
  const due = open.find((each) => each.documentId === unclaimed.id)!.id;
  const gone = { id: randomUUID(), due, reason: 'No invoice' };
  assert.deepEqual(await writeOffTax(server, null, mine, unclaimed.id, gone, who), { id: gone.id });
  await book();
  await recordSupplyInfo(server, mine, { document: unclaimed.id, heldOn: '2026-12-01', ...who });
  const written = await addCredit(server, mine, 'bill', unclaimed.id, note, who);
  assert.equal(typeof written === 'object' && written.refused[0]!.code, 'not-built');

  const whole = await paidBill('p3', '115000');
  await credit(whole.id, 'PC-3', '23000');
  await refund(whole.id, '230.00');
  await credit(whole.id, 'PC-4', '11500');
  assert.deepEqual(await dues(whole.id), [
    'input_adjustment 1500 1500',
    'input_adjustment 3000 3000',
    'standard_purchase 115000 15000',
  ]);
});

test('a credit set off against another bill pays it in payable, claims its tax on that day and can be undone', async () => {
  const who = { by: { operator: 'Olive' }, now: context.now, maxAgeDays: 4 };
  const book = () => server.withTenant(mine, (client) =>
    client.query("UPDATE postings SET state = 'booked', entry_id = id::text WHERE state = 'pending'"));
  const approved = async (number: string, amount: string, tax: string, supplier = 'Set Off Supplies') => {
    const id = randomUUID();
    const lines = [{ account: '400', amount, taxCode: 'standard_purchase', tax }];
    await createDraft(server, mine, id, readFields({ supplier, number, date: '2027-04-01', lines })!, context);
    await approveDraft(server, null, mine, { id, revision: 1, supplyInfo: 'held', anyway: 'a bill of its own' }, context);
    return id;
  };
  const pay = async (bill: string, amount: string) => {
    await payOther(server, null, mine, bill, { id: randomUUID(), date: '2027-04-02', account: '900', amount }, who);
    await book();
  };
  const dues = async (bill: string) =>
    (await server.withTenant(mine, (client) => duesWithin(client, mine, '2027-04-01', '2027-04-30')))
      .filter((each) => each.documentId === bill)
      .map(({ gross, tax }) => `${gross} ${tax}`)
      .sort();
  const from = await approved('s1', '115000', '15000');
  await pay(from, '115000');
  const bill = await approved('s2', '57500', '7500', 'set  off supplies');
  const other = await approved('s3', '57500', '7500', 'Someone Else');
  const asked: SetOff = { id: randomUUID(), date: '2027-04-02', from, amount: '23000' };
  const codeOf = async (target: string, change: Partial<SetOff> = {}) => {
    const answer = await setOff(server, null, mine, target, { ...asked, id: randomUUID(), ...change }, who);
    assert.ok(answer);
    return 'refused' in answer ? answer.refused[0]!.code : 'saved';
  };
  const note = { id: randomUUID(), number: 'SO-1', date: '2027-04-01', received: '2027-04-02', reason: 'Returned', lines: [{ line: 1, gross: '23000' }] };
  assert.equal(await addCredit(server, mine, 'bill', from, note, who), 'saved');
  await book();
  assert.equal(await codeOf(other), 'other_supplier');
  assert.equal(await codeOf(from), 'unknown_document');
  assert.equal(await codeOf(bill, { date: '2027-04-01' }), 'bad_date');
  assert.equal(await codeOf(bill, { date: '2027-04-03' }), 'bad_date');
  const { party } = (await server.withTenant(mine, (client) =>
    client.query<{ party: string }>("SELECT party FROM documents WHERE number = 'u1'"))).rows[0]!;
  const foreign = (await server.withTenant(mine, (client) =>
    client.query<{ id: string }>("SELECT id FROM documents WHERE number = 'u1'"))).rows[0]!.id;
  const home = await approved('s4', '57500', '7500', party);
  assert.equal(await codeOf(home, { from: foreign }), 'not_owed');

  const small = await approved('s7', '11500', '1500');
  const offered = async (document: string, may = () => true, now = who.now) =>
    (await documentDetail(server, mine, 'bill', document, may, now))!.setOffs;
  const owed = [{ bill: from, number: 's1', date: '2027-04-01', owed: { amount: '23000', currency: 'NZD' } }];
  assert.deepEqual(await offered(bill), owed);
  assert.deepEqual(await offered(small), owed);
  assert.equal(await offered(other), undefined);
  assert.equal(await offered(from), undefined);
  assert.equal(await offered(home), undefined);
  assert.equal(await offered(bill, () => false), undefined);
  assert.equal(await offered(bill, () => true, new Date('2027-04-01T00:00:00Z')), undefined);

  const plan = await planSetOff(server, mine, bill, asked, who);
  assert.ok(plan && 'entry' in plan);
  assert.deepEqual(plan.tax.map(({ gross, tax }) => [gross.amount, tax.amount]), [['23000', '3000']]);
  assert.equal(plan.dueDay, '2027-04-02');
  assert.equal(await setOff(server, null, theirs, bill, asked, who), undefined);
  const locked = await setOff(server, null, mine, bill, asked, { ...who, lockedThrough: '2027-04-02' });
  assert.equal(locked && 'refused' in locked && locked.refused[0]!.code, 'period_locked');
  assert.deepEqual(await setOff(server, null, mine, bill, asked, who), { id: asked.id });
  assert.deepEqual(await setOff(server, null, mine, bill, asked, who), { id: asked.id });
  const claimed = await dues(from);
  await book();
  assert.deepEqual(await dues(bill), ['23000 3000']);
  assert.deepEqual(await dues(from), claimed);
  assert.equal(await codeOf(bill), 'not_owed');
  assert.equal(await offered(bill), undefined);
  for (const change of [{ amount: '100' }, { date: '2027-04-01' }, { from: other }]) {
    assert.equal(await codeOf(bill, { id: asked.id, ...change }), 'payment_exists');
  }
  const seen = async (document: string) =>
    (await documentDetail(server, mine, 'bill', document, () => true))!.payments.find(({ setOff }) => setOff)!;
  assert.deepEqual([(await seen(bill)).setOff!.bill, (await seen(from)).amount.amount], [from, '-23000']);

  await pay(bill, '34500');
  assert.deepEqual(await dues(bill), ['23000 3000', '34500 4500']);
  assert.deepEqual(await undoOtherPayment(server, null, mine, { document: bill, payment: asked.id }, who), { id: asked.id });
  await book();
  assert.deepEqual(await dues(bill), ['-23000 -3000', '23000 3000', '34500 4500']);
  assert.equal(await codeOf(bill, { id: asked.id }), 'payment_exists');
  assert.equal(await codeOf(bill), 'saved');

  await server.withTenant(mine, (client) => client.query(
    `UPDATE postings SET state = 'refused', refusal = 'UNBALANCED' WHERE state = 'pending' AND kind = 'set_off'`));
  const { bookings } = await server.withTenant(mine, (client) => listRefused(client, mine));
  assert.equal(bookings.find(({ what }) => what.startsWith('Set-off on bill s2, '))?.action,
    'Set the credit off against the bill again if it is still missing. Then mark this line as dealt with.');
  const replan = await planSetOff(server, mine, bill, { ...asked, id: randomUUID() }, who);
  assert.ok(replan && 'entry' in replan);
  assert.deepEqual(replan.tax.map(({ gross, tax }) => [gross.amount, tax.amount]), [['23000', '3000']]);
  assert.equal(await codeOf(bill), 'saved');

  const gone = await approved('s5', '57500', '7500');
  await pay(gone, '57500');
  const all = { id: randomUUID(), number: 'SO-2', date: '2027-04-02', reason: 'Returned', lines: [{ line: 1, gross: '57500' }] };
  assert.equal(await addCredit(server, mine, 'bill', gone, all, who), 'saved');
  await book();
  const next = await approved('s6', '57500', '7500');
  const held = await dues(gone);
  assert.equal(await codeOf(next, { from: gone, amount: '57500' }), 'saved');
  await book();
  assert.deepEqual(await dues(next), ['57500 7500']);
  assert.deepEqual(await dues(gone), held);
});


test('a stopped account stays stopped over a chart import, leaves the report lines, and is its tenant own', async () => {
  const chart = Buffer.from('code,name,type\n270,Old sales,income\n');
  const bring = () => importAccounts(server, mine, chart, { by: context.by });
  const stop = (tenant: string, code: string) => setInUse(server, tenant, { code, inUse: false, dryRun: false, by: context.by, now: context.now });
  const listed = async () => {
    const answer = await reportLineAccounts(server, mine);
    return 'refused' in answer ? [] : answer.accounts.map(({ code }) => code).filter((code) => code === '270');
  };
  await bring();
  assert.deepEqual(await listed(), ['270']);
  const foreign = await stop(theirs, '270');
  assert.equal('refused' in foreign && foreign.refused[0].code, 'no_account');
  const invoice = randomUUID();
  await createInvoiceDraft(server, mine, invoice, readInvoiceFields({ lines: [{ account: '270', amount: '100' }] })!, context);
  await server.withTenant(mine, (client) =>
    client.query('UPDATE invoice_drafts SET approved_at = $2, sequence = 900 WHERE id = $1', [invoice, context.now]));
  assert.deepEqual(await stop(mine, '270'), { changed: true, balances: [] });
  assert.deepEqual(await stop(mine, '270'), { changed: false, balances: [] });
  assert.deepEqual(await bring(), { added: 0, renamed: 0, unchanged: 1, stopped: 1 });
  assert.deepEqual(await listed(), []);
});
