import assert from 'node:assert/strict';
import { keyOf } from '../../src/invoices/booking.ts';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { openDocuments } from '../../src/bank/coding.ts';
import { planReversal, saveReversal } from '../../src/books/reversal.ts';
import { planCorrection, saveCorrection } from '../../src/books/opening-correction.ts';
import { addCredit, planCredit } from '../../src/documents/credits.ts';
import { documentDetail } from '../../src/documents/pages.ts';
import { payOther } from '../../src/documents/paid-other.ts';
import { taxReturnPreview } from '../../src/tax/returns.ts';
import { menuFigures } from '../../src/menu/figures.ts';
import { exit } from '../../src/command.ts';
import { documentCommands } from '../../src/document-commands.ts';
import { listItems, openList, planItems, removeItem, saveItems } from '../../src/documents/open-items.ts';
import { itemList } from '../../src/documents/add-items.ts';
import { addItems } from '../../src/documents/add-items.ts';
import { openingGstMoved, takeBackOpeningGst } from '../../src/documents/opening-gst-back.ts';
import { listRefused } from '../../src/menu/refused.ts';
import { reportLineAccounts } from '../../src/reports/lines.ts';
import { openingGstView, planOpeningGst, saveOpeningGst, unsettledItems } from '../../src/documents/opening-gst.ts';
import { judgeItemsMapping, type ItemsMapping } from '../../src/documents/own-items.ts';
import { fxPosition } from '../../src/reports/fx-position.ts';
import { postingStore } from '../../src/outbox/store.ts';
import { unpaidTax } from '../../src/tax/account-check.ts';
import { setTax } from '../../src/tax/settings.ts';
import type { Refused } from '../../src/refusal.ts';
import { recordSupplyInfo } from '../../src/documents/supply-info.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [mine, theirs] = [randomUUID(), randomUUID()];
const who = { by: { operator: 'tester' }, now: new Date() };
const given = { from: '2024-04-01', basis: 'payments', filingMonths: '6', cycleEndMonth: '3' };
const file = (gross: string) =>
  Buffer.from(`kind,number,party,date,account,code,gross,tax,supply_info\nbill,1,Someone,2025-03-01,400,standard_purchase,${gross},15.00,not_held`);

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

const inTenant = (text: string, tenant = mine) =>
  server.withTenant(tenant, async (client) => (await client.query(text)).rows);

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
  const [costs, payable, receivable, pending, sales, opening, clearing] = Array.from({ length: 7 }, () => randomUUID());
  await inTenant(`INSERT INTO books VALUES ('${mine}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`);
  await inTenant(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ('${mine}', '1900-01-01', 3)`);
  for (const [id, account, type, role] of [
    [costs, '400', 'expense', 'NULL'],
    [payable, '800', 'liability', "'payable'"],
    [receivable, '610', 'asset', "'receivable'"],
    [pending, '830', 'liability', "'tax_pending'"],
    [sales, '200', 'income', 'NULL'],
    [clearing, '840', 'liability', "'fx_clearing'"],
  ]) {
    await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
      VALUES ('${mine}', '${id}', '${account}', 'x', '${type}', ${role})`);
  }
  assert.equal(await setTax(server, mine, given, who), true);
  const early = await planItems(server, mine, file('115.00'));
  assert.ok('refused' in early);
  assert.equal(early.refused[0].code, 'no_opening');
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
      VALUES ('${mine}', '${opening}', 'opening', 'acc:opening/1', '2025-03-31');
    INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
      VALUES ('${mine}', '${opening}', 1, '${costs}', 'debit', 10000, 'NZD'),
        ('${mine}', '${opening}', 2, '${payable}', 'credit', 10000, 'NZD'),
        ('${mine}', '${opening}', 3, '${receivable}', 'debit', 23000, 'NZD'),
        ('${mine}', '${opening}', 4, '${pending}', 'credit', 3000, 'NZD'),
        ('${mine}', '${opening}', 5, '${sales}', 'credit', 20000, 'NZD'),
        ('${mine}', '${opening}', 6, '${receivable}', 'debit', 11500, 'USD'),
        ('${mine}', '${opening}', 7, '${clearing}', 'credit', 11500, 'USD'),
        ('${mine}', '${opening}', 8, '${clearing}', 'debit', 20000, 'NZD')`);
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('open items are stored once, with their tax and no posting, and are only marked as removed', async () => {
  const shown = await planItems(server, mine, file('115.00'));
  assert.ok(!('refused' in shown));
  assert.deepEqual([shown.added.length, shown.totals.payable, shown.opening.payable, shown.contacts], [1, 11500n, 10000n, 1]);
  assert.deepEqual(await listItems(server, mine), []);

  const user = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${mine}', '${user}', 'Sam')`);
  const asked = { bytes: file('115.00'), user, now: new Date() };
  const checked = await addItems(server, mine, { ...asked, dryRun: true });
  assert.ok(!('refused' in checked));
  assert.deepEqual([checked.added, checked.gstDiffers, checked.gstToMove], [1, true, false]);
  assert.deepEqual(await listItems(server, mine), []);
  const saved = await addItems(server, mine, { ...asked, dryRun: false });
  assert.ok(!('refused' in saved));
  assert.deepEqual([saved.added, saved.gstToMove], [1, true]);
  assert.deepEqual(await inTenant("SELECT user_id, operator FROM events WHERE action = 'items_imported'"), [{ user_id: user, operator: null }]);
  const again = await saveItems(server, mine, file('115.00'), who);
  assert.ok(!('refused' in again));
  assert.deepEqual([again.added.length, again.known, again.contacts, again.totals.payable], [0, 1, 0, 11500n]);
  const linked = 'SELECT c.name FROM documents d JOIN contacts c ON c.tenant_id = d.tenant_id AND c.id = d.contact_id';
  assert.deepEqual(await inTenant(linked), [{ name: 'Someone' }]);
  const mapping = judgeItemsMapping(
    '{"all":"bill","number":"No","party":"Who","date":{"column":"On"},"account":"A","code":"C","gross":"G","tax":"T","supply_info":"H"}',
  ) as ItemsMapping;
  const exported = Buffer.from('No,Who,On,A,C,G,T,H\n1,Someone,2025-03-01,400,standard_purchase,$115.00,$15.00,not_held');
  const mapped = await planItems(server, mine, exported, mapping);
  assert.ok(!('refused' in mapped));
  assert.deepEqual([mapped.added.length, mapped.known], [0, 1]);
  const changed = await saveItems(server, mine, file('116.00'), who);
  assert.ok('refused' in changed);
  assert.equal(changed.refused[0].code, 'item_exists');
  const redated = await saveItems(server, mine, Buffer.from(String(file('115.00')).replace('03-01', '03-02')), who);
  assert.ok('refused' in redated);
  assert.equal(redated.refused[0].code, 'item_exists');

  const [item, ...more] = await listItems(server, mine);
  assert.deepEqual([item.gross, more.length], ['11500', 0]);
  assert.deepEqual(await inTenant('SELECT direction, supply_info, tax FROM tax_rows'), [
    { direction: 'purchase', supply_info: 'not_held', tax: '1500' },
  ]);
  assert.equal((await inTenant('SELECT count(*)::int AS count FROM postings'))[0].count, 1);
  for (const table of ['documents', 'document_lines', 'tax_rows']) {
    assert.deepEqual(await inTenant(`SELECT 1 FROM ${table}`, theirs), []);
    await assert.rejects(inTenant(`DELETE FROM ${table}`), /permission denied/);
  }
  const owner = new Database(new pg.Pool(at('accounting_migrator')));
  for (const [change, message] of [
    ["UPDATE documents SET party = 'Another'", /only marked as removed/],
    ['UPDATE document_lines SET account_id = account_id', /UPDATE on document_lines is not allowed/],
  ] as const) {
    await assert.rejects(
      owner.withTenant(mine, (client) => client.query(change)),
      message,
    );
  }
  for (const table of ['documents', 'document_lines']) {
    await assert.rejects(
      owner.withTenant(mine, (client) => client.query(`DELETE FROM ${table}`)),
      /DELETE on document(s|_lines) is not allowed/,
    );
  }
  await owner.close();

  assert.equal((await removeItem(server, theirs, item.id, who) as Refused).refused[0]!.code, 'no_item');
  const held = await recordSupplyInfo(server, mine, { document: item.id, heldOn: '2025-03-02', ...who });
  assert.ok(held && !('refused' in held), JSON.stringify(held));
  assert.deepEqual(await removeItem(server, mine, item.id, who), {
    ...{ kind: 'bill', number: '1', party: 'Someone', date: '2025-03-01', dueDate: null },
    lines: [{ account: '400', code: 'standard_purchase', supplyInfo: 'held', gross: { amount: '11500', currency: 'NZD' }, tax: { amount: '1500', currency: 'NZD' }, worth: null }],
  });
  assert.equal((await removeItem(server, mine, item.id, who) as Refused).refused[0]!.code, 'no_item');
  await assert.rejects(inTenant('UPDATE documents SET removed_at = NULL'), /only marked as removed/);
  const replaced = await saveItems(server, mine, file('116.00'), who);
  assert.ok(!('refused' in replaced));
  assert.deepEqual([replaced.added.length, replaced.totals.payable], [1, 11600n]);
  assert.deepEqual(
    (await inTenant("SELECT action FROM events WHERE action LIKE 'item%' ORDER BY action")).map(({ action }) => action),
    ['item_removed', 'items_imported', 'items_imported'],
  );
});

test('an invoice is a sale, on the receivable side of the opening balances', async () => {
  const invoice = Buffer.from(
    'kind,number,party,date,account,code,gross,tax,supply_info\ninvoice,9,Someone,2025-03-01,200,standard_sale,230.00,30.00,',
  );
  const saved = await saveItems(server, mine, invoice, who);
  assert.ok(!('refused' in saved));
  assert.deepEqual(saved.totals, { receivable: 23000n, payable: 11600n, taxPending: 1500n, foreign: [] });
  assert.deepEqual(saved.opening, {
    receivable: 23000n,
    payable: 10000n,
    taxPending: 3000n,
    foreign: [{ currency: 'USD', receivable: 11500n, payable: 0n, receivableHome: 20000n, payableHome: 0n }],
  });
  assert.deepEqual(await inTenant("SELECT supply_info, tax FROM tax_rows WHERE direction = 'sale'"), [
    { supply_info: null, tax: '3000' },
  ]);

  const dated = (due: string) =>
    saveItems(
      server,
      mine,
      Buffer.from(
        `kind,number,party,date,account,code,gross,tax,supply_info,due_date\ninvoice,10,Someone,2025-03-01,200,standard_sale,230.00,30.00,,${due}`,
      ),
      who,
    );
  for (const [due, added] of [['2025-04-20', 1], ['2025-04-20', 0], ['', 0]] as const) {
    const again = await dated(due);
    assert.ok(!('refused' in again), due);
    assert.equal(again.added.length, added);
  }
  const moved = await dated('2025-04-21');
  assert.ok('refused' in moved);
  assert.equal(moved.refused[0].code, 'item_exists');
  const listed = await listItems(server, mine);
  assert.equal(listed.find(({ number }) => number === '10')?.dueDate, '2025-04-20');
});

test('an open invoice in another currency is stored with its home value and tax, and no rate', async () => {
  const bytes = Buffer.from(
    'kind,number,party,date,account,code,gross,tax,supply_info,due_date,currency,home_value\n' +
      'invoice,F1,Someone,2025-03-01,200,standard_sale,115.00,15.00,,,USD,200.00',
  );
  const saved = await saveItems(server, mine, bytes, who);
  assert.ok(!('refused' in saved));
  assert.deepEqual(saved.opening.foreign, saved.totals.foreign);
  const stored = await inTenant(`SELECT d.currency, d.rate_quoted, t.gross::text, t.home_tax::text, t.home_gross::text
    FROM documents d JOIN tax_rows t ON t.tenant_id = d.tenant_id AND t.document_id = d.id WHERE d.number = 'F1'`);
  assert.deepEqual(stored, [{ currency: 'USD', rate_quoted: null, gross: '11500', home_tax: '2609', home_gross: '20000' }]);
  const again = await saveItems(server, mine, bytes, who);
  assert.ok(!('refused' in again));
  assert.deepEqual([again.added.length, again.known], [0, 1]);
  assert.deepEqual(again.totals.foreign, saved.totals.foreign);
  const revalued = await saveItems(server, mine, Buffer.from(bytes.toString().replace('200.00', '201.00')), who);
  assert.ok('refused' in revalued);
  assert.equal(revalued.refused[0].code, 'item_exists');
  await inTenant(`INSERT INTO rates (tenant_id, operator, currency, rate_date, number, quoted, quote, source)
    VALUES ('${mine}', 'tester', 'USD', '2026-04-01', 1, 1.6, 'home_per_foreign', 'typed')`);
  const position = await fxPosition(server, mine, '2026-04-01', 4);
  assert.ok(!('refused' in position), JSON.stringify(position));
  assert.deepEqual(
    position.rows.map(({ kind, balance, carried, value, difference }) => [kind, balance.amount, carried.amount, value.amount, difference.amount]),
    [['receivable', '11500', '20000', '18400', '-1600']],
  );
  const listed = (await listItems(server, mine)).find(({ number }) => number === 'F1')!;
  const removed = await removeItem(server, mine, listed.id, who);
  assert.ok(!('refused' in removed));
  assert.deepEqual([removed.kind, removed.lines[0]!.gross, removed.lines[0]!.worth], ['invoice', { amount: '11500', currency: 'USD' }, { amount: '20000', currency: 'NZD' }]);
});

async function booksWithOpening(balanced = 0) {
  const fresh = randomUUID();
  const [gst, receivable, sales, opening, balancing] = Array.from({ length: 5 }, () => randomUUID());
  await inTenant(`INSERT INTO books VALUES ('${fresh}', 'other-ledger', 'NZ', 'NZD', 'Pacific/Auckland')`, fresh);
  await inTenant(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ('${fresh}', '1900-01-01', 3)`, fresh);
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role) VALUES
    ('${fresh}', '${gst}', '820', 'GST', 'liability', 'tax'),
    ('${fresh}', '${receivable}', '610', 'Owed', 'asset', 'receivable'),
    ('${fresh}', '${sales}', '200', 'Sales', 'income', NULL),
    ('${fresh}', '${balancing}', 'OPENING', 'Opening balances', 'equity', 'opening_balances')`, fresh);
  assert.equal(await setTax(server, fresh, given, who), true);
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
      VALUES ('${fresh}', '${opening}', 'opening', 'acc:opening/1', '2025-03-31');
    INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
      VALUES ('${fresh}', '${opening}', 1, '${receivable}', 'debit', 11500, 'NZD'),
        ('${fresh}', '${opening}', 2, '${gst}', 'credit', 1500, 'NZD'),
        ('${fresh}', '${opening}', 3, '${sales}', 'credit', 10000, 'NZD')
        ${balanced ? `, ('${fresh}', '${opening}', 4, '${sales}', 'debit', ${balanced}, 'NZD'), ('${fresh}', '${opening}', 5, '${balancing}', 'credit', ${balanced}, 'NZD')` : ''}`, fresh);
  return { fresh, gst, sales, opening };
}

test('GST the opening does not hold is taken from Opening balances, for invoices and bills together, and can be taken back', async () => {
  const { fresh } = await booksWithOpening(7000);
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ('${fresh}', gen_random_uuid(), '400', 'Costs', 'expense')`, fresh);
  const items = 'kind,number,party,date,account,code,gross,tax,supply_info\ninvoice,9,Someone,2025-03-01,200,standard_sale,115.00,15.00,\nbill,1,Someone,2025-03-01,400,standard_purchase,46.00,6.00,held';
  assert.ok(!('refused' in (await saveItems(server, fresh, Buffer.from(items), who))));
  const view = await openingGstView(server, fresh);
  assert.ok(view && 'date' in view);
  assert.deepEqual([view.tax.balance.amount, view.tax.opened, view.opening.balance.amount], ['1500', true, '7000']);
  const by = { operator: 'tester' };
  assert.equal(typeof (await saveOpeningGst(server, fresh, 900n, 'opening_balances', by)), 'string');
  assert.equal(await planOpeningGst(server, fresh), undefined);
  const book = () => connected('postgres', (client) => client.query(`UPDATE postings SET state = 'booked', entry_id = external_id WHERE tenant_id = '${fresh}' AND state = 'pending'`), name);
  assert.equal(await openingGstMoved(server, fresh), undefined);
  await book();
  const moved = await openingGstMoved(server, fresh);
  assert.deepEqual([moved?.from, moved?.to, moved?.amount.amount], ['OPENING', 'GSTUNPAID', '900']);
  const other = await takeBackOpeningGst(server, fresh, 'acc:opening/1', by);
  assert.ok(typeof other !== 'string');
  assert.equal(other.refused[0]!.code, 'difference');
  const takeBack = () => takeBackOpeningGst(server, fresh, moved!.key, by);
  const owner = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${fresh}', '${owner}', 'Owner')`, fresh);
  const closeThrough = (seq: number, from: string, to: string) =>
    inTenant(`INSERT INTO book_closes (tenant_id, seq, from_date, to_date, user_id) VALUES ('${fresh}', ${seq}, ${from}, ${to}, '${owner}')`, fresh);
  await closeThrough(1, 'NULL', "'2025-03-31'");
  const shut = await takeBack();
  assert.equal(typeof shut !== 'string' && shut.refused[0]!.code, 'closed_books');
  await closeThrough(2, "'2025-03-31'", 'NULL');
  for (const [whose, key, code] of [[fresh, 'acc:opening-added/99', 'no_posting'], [randomUUID(), moved!.key, 'no_posting']] as const) {
    const none = await takeBackOpeningGst(server, whose, key, by);
    assert.equal(typeof none !== 'string' && none.refused[0]!.code, code);
  }
  const locked = await takeBackOpeningGst(server, fresh, moved!.key, by, { lockedThrough: '2025-03-31' });
  assert.equal(typeof locked !== 'string' && locked.refused[0]!.code, 'period_locked');
  const reversal = await takeBack();
  assert.equal(typeof reversal, 'string');
  assert.equal(await openingGstMoved(server, fresh), undefined);
  assert.equal(await takeBack(), reversal);
  await book();
  assert.equal(await openingGstMoved(server, fresh), undefined);
  const again = await planOpeningGst(server, fresh);
  assert.ok(again && !('refused' in again));
  assert.deepEqual([again.difference, again.tax, again.balancing], [900n, 1500n, 7000n]);
});

test('the move waits while the opening day is closed, items stored later move again and a move can be taken back', async () => {
  const { fresh } = await booksWithOpening();
  const items = 'kind,number,party,date,account,code,gross,tax,supply_info\ninvoice,9,Someone,2025-03-01,200,standard_sale,115.00,15.00,';
  assert.ok(!('refused' in (await saveItems(server, fresh, Buffer.from(items), who))));
  const by = { operator: 'tester' };
  const owner = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${fresh}', '${owner}', 'Owner')`, fresh);
  const closeThrough = (seq: number, from: string, to: string) =>
    inTenant(`INSERT INTO book_closes (tenant_id, seq, from_date, to_date, user_id) VALUES ('${fresh}', ${seq}, ${from}, ${to}, '${owner}')`, fresh);
  await closeThrough(1, 'NULL', "'2025-03-31'");
  const shut = await saveOpeningGst(server, fresh, 1500n, 'tax', by);
  assert.ok(typeof shut !== 'string');
  assert.deepEqual([shut.refused[0]!.code, shut.refused[0]!.value], ['closed_books', '2025-03-31']);
  const view = await openingGstView(server, fresh);
  assert.ok(view && 'date' in view);
  assert.equal(view.closed, '2025-03-31');
  const said: string[] = [];
  const output = { say: (line: string) => said.push(line), warn: (line: string) => said.push(line) };
  for (const values of [{}, { book: 'true', difference: '15.00', from: '820' }] as Record<string, string>[]) {
    assert.equal(await documentCommands['open-items gst']!.act({ database: server }, { tenant: fresh, ...values }, output, {} as never, {}), exit.refusedInput);
    assert.match(said.at(-1)!, /closed through 2025-03-31/);
  }
  await closeThrough(2, "'2025-03-31'", "'2025-03-30'");
  const locked = await saveOpeningGst(server, fresh, 1500n, 'tax', by, { lockedThrough: '2025-03-31' });
  assert.equal(typeof locked !== 'string' && locked.refused[0]!.code, 'period_locked');
  assert.equal((await openingGstMoved(server, fresh))?.key, undefined);
  const moved = await saveOpeningGst(server, fresh, 1500n, 'tax', by);
  assert.equal(typeof moved, 'string');
  const state = (to: string, refusal: string) =>
    connected('postgres', (client) => client.query(`UPDATE postings SET state = '${to}', refusal = ${refusal} WHERE tenant_id = '${fresh}' AND id = '${moved as string}'`), name);
  await state('refused', "'PERIOD_LOCKED through 2025-03-31'");
  const [listed] = (await server.withTenant(fresh, (client) => listRefused(client, fresh))).bookings;
  assert.deepEqual([listed!.what, listed!.action], ['Move of GST on unpaid invoices and bills', 'Move it again on the Opening balances page. Then mark this line as dealt with.']);
  assert.equal(typeof (await saveOpeningGst(server, fresh, 1500n, 'tax', by)), 'string');
  const second = items.replace('9,Someone', '10,Someone').replace('115.00,15.00', '69.00,9.00');
  assert.ok(!('refused' in (await saveItems(server, fresh, Buffer.from(second), who))));
  assert.equal(typeof (await saveOpeningGst(server, fresh, 900n, 'tax', by)), 'string');
  assert.equal(await planOpeningGst(server, fresh), undefined);
  await connected('postgres', (client) => client.query(`UPDATE postings SET state = 'booked', entry_id = external_id WHERE tenant_id = '${fresh}' AND state = 'pending'`), name);
  const lockedBack = await takeBackOpeningGst(server, fresh, 'acc:opening-added/3', by, { lockedThrough: '2025-03-31' });
  assert.equal(typeof lockedBack !== 'string' && lockedBack.refused[0]!.code, 'period_locked');
  const older = await takeBackOpeningGst(server, fresh, 'acc:opening-added/2', by);
  assert.equal(typeof older !== 'string' && older.refused[0]!.code, 'difference');
  assert.equal(typeof (await takeBackOpeningGst(server, fresh, 'acc:opening-added/3', by)), 'string');
  const first = await planReversal(server, fresh, 'acc:opening-added/2');
  assert.ok(!('refused' in first));
  assert.equal(typeof (await saveReversal(server, fresh, first)), 'string');
  await connected('postgres', (client) => client.query(`UPDATE postings SET state = 'booked', entry_id = external_id WHERE tenant_id = '${fresh}' AND kind = 'reversal'`), name);
  const again = await planOpeningGst(server, fresh);
  assert.ok(again && !('refused' in again));
  assert.equal(again.difference, 2400n);
  assert.equal(typeof (await saveOpeningGst(server, fresh, 2400n, 'tax', by)), 'string');
  await connected('postgres', (client) => client.query(`UPDATE postings SET state = 'booked', entry_id = external_id WHERE tenant_id = '${fresh}' AND state = 'pending'`), name);
  const back = await takeBackOpeningGst(server, fresh, (await openingGstMoved(server, fresh))!.key, by);
  await connected('postgres', (client) => client.query(`UPDATE postings SET state = 'refused', refusal = 'PERIOD_LOCKED through 2025-03-31' WHERE tenant_id = '${fresh}' AND id = '${back as string}'`), name);
  const stopped = (await server.withTenant(fresh, (client) => listRefused(client, fresh))).bookings.find(({ posting }) => posting === back);
  assert.equal(stopped?.action, 'Take the move back again on the Opening balances page.');
  const lines = await reportLineAccounts(server, fresh);
  assert.ok('banked' in lines);
  assert.equal(lines.banked, false);
});

test('a correction keeps the date of carried-in items and moved GST, the moved figure and a closed account', async () => {
  const { fresh } = await booksWithOpening();
  const items = 'kind,number,party,date,account,code,gross,tax,supply_info\ninvoice,9,Someone,2025-03-01,200,standard_sale,115.00,15.00,';
  assert.ok(!('refused' in (await saveItems(server, fresh, Buffer.from(items), who))));
  const book = (tenant = fresh) => connected('postgres', (client) => client.query(`UPDATE postings SET state = 'booked', entry_id = external_id WHERE tenant_id = '${tenant}' AND state = 'pending'`), name);
  await book();
  const asked = (date: string, rows: string) => ({ date, bytes: Buffer.from(`code,debit,credit\n${rows}`), now: new Date(), late: {} });
  const same = '610,115.00,\n820,,15.00\n200,,100.00';
  const codes = async (date: string, rows: string) => {
    const planned = await planCorrection(server, fresh, asked(date, rows));
    return 'refused' in planned ? planned.refused.map(({ code }) => code) : [];
  };
  assert.deepEqual(await codes('2025-02-28', same), ['items_after']);
  assert.equal(typeof (await saveOpeningGst(server, fresh, 1500n, 'tax', { operator: 'tester' })), 'string');
  await book();
  assert.deepEqual(await codes('2025-03-30', same), ['opening_gst_moved']);
  assert.deepEqual(await codes('2025-03-31', `${same.replace('100.00', '95.00')}\nGSTUNPAID,,5.00`), ['opening_gst_moved']);
  await connected('postgres', (client) => client.query(`UPDATE accounts SET stopped_at = now() WHERE tenant_id = '${fresh}' AND code = '200'`), name);
  assert.deepEqual(await codes('2025-03-31', '610,115.00,\n820,,25.00\n200,,90.00'), ['account_stopped']);
  const elsewhere = await booksWithOpening();
  await book(elsewhere.fresh);
  const uneven = await planCorrection(server, elsewhere.fresh, asked('2025-03-31', '610,115.00,\n820,,25.00\n200,,80.00'));
  assert.ok(!('refused' in uneven), JSON.stringify(uneven));
  assert.equal(uneven.unbalanced, true);
  const even = await planCorrection(server, elsewhere.fresh, asked('2025-03-31', '610,115.00,\n820,,25.00\n200,,90.00'));
  assert.ok(!('refused' in even), JSON.stringify(even));
  assert.equal(even.unbalanced, undefined);
  const other = await saveCorrection(server, fresh, {
    ...asked('2025-03-31', '610,115.00,\n820,,25.00\n200,,100.00'), replaces: elsewhere.opening, reason: 'late bills', user: randomUUID(),
  });
  assert.equal(typeof other === 'string' ? other : other.refused[0]!.code, 'opening_changed');
});

test('no unpaid GST is moved while the opening entry is being taken back', async () => {
  const { fresh } = await booksWithOpening();
  const items = 'kind,number,party,date,account,code,gross,tax,supply_info\ninvoice,9,Someone,2025-03-01,200,standard_sale,115.00,15.00,';
  assert.ok(!('refused' in (await saveItems(server, fresh, Buffer.from(items), who))));
  assert.ok(await planOpeningGst(server, fresh));
  await connected('postgres', (client) => client.query(`UPDATE postings SET state = 'booked', entry_id = external_id WHERE tenant_id = '${fresh}' AND state = 'pending'`), name);
  const original = await planReversal(server, fresh, 'acc:opening/1');
  assert.ok(!('refused' in original));
  assert.equal(typeof (await saveReversal(server, fresh, original)), 'string');
  assert.equal(await planOpeningGst(server, fresh), undefined);
});

test('new books get the account for unpaid GST, and the opening GST of open items moves there once', async () => {
  const { fresh, gst, sales, opening } = await booksWithOpening();
  assert.equal(await planOpeningGst(server, fresh), undefined);
  const items = 'kind,number,party,date,account,code,gross,tax,supply_info\ninvoice,9,Someone,2025-03-01,200,standard_sale,115.00,15.00,';
  assert.ok(!('refused' in (await saveItems(server, fresh, Buffer.from(items), who))));
  const move = await planOpeningGst(server, fresh);
  assert.ok(move && !('refused' in move));
  assert.deepEqual([move.difference, move.from, move.to], [1500n, '820', 'GSTUNPAID']);
  const item = (await listItems(server, fresh))[0]!.id;
  const waits = () => server.withTenant(fresh, (client) => unsettledItems(client, fresh, [item]));
  assert.deepEqual(await waits(), [item]);
  const coded = () => server.withTenant(fresh, async (client) => (await openDocuments(client, fresh, [{ document: item, amount: '115.00' }]))[0]!.unsettledGst);
  const credit = () => planCredit(server, fresh, 'invoice', item, { date: '2025-04-01', received: undefined, lines: [] }, { now: new Date() });
  const figure = async () => (await menuFigures(server, fresh, (permission) => permission === 'opening.read', new Date())).openingGst;
  assert.equal(await coded(), true);
  const refusedCredit = await credit();
  assert.ok(refusedCredit && 'refused' in refusedCredit);
  assert.equal(refusedCredit.refused[0]!.code, 'opening_gst');
  assert.equal(await figure(), true);
  const view = await openingGstView(server, fresh);
  assert.ok(view && 'date' in view);
  assert.deepEqual([view.date, view.difference], ['2025-03-31', { amount: '1500', currency: 'NZD' }]);
  const said: string[] = [];
  const gstCommand = (values: Record<string, string>) =>
    documentCommands['open-items gst']!.act({ database: server }, { tenant: fresh, ...values }, { say: (line) => said.push(line), warn: (line) => said.push(line) }, {} as never, {});
  assert.equal(await gstCommand({}), exit.done);
  assert.equal(said.at(-1), 'nothing is written; to book it, run this again with --book --difference=15.00 and one --from');
  assert.equal(await gstCommand({ book: 'true', difference: '15.00' }), exit.refusedInput);
  assert.match(said.at(-1)!, /--from=820 or --from=OPENING/);
  assert.equal(await gstCommand({ book: 'true', difference: '14.99' }), exit.refusedInput);
  assert.match(said.at(-1)!, /--book needs --difference=15.00/);
  const stale = await saveOpeningGst(server, fresh, 1499n, 'tax', { operator: 'tester' });
  assert.ok(typeof stale !== 'string');
  assert.equal(stale.refused[0].code, 'difference');
  assert.equal(typeof (await saveOpeningGst(server, fresh, 1500n, 'tax', { operator: 'tester' })), 'string');
  assert.equal(await planOpeningGst(server, fresh), undefined);
  assert.deepEqual(await waits(), []);
  assert.equal(await openingGstView(server, fresh), null);
  assert.equal(await coded(), undefined);
  assert.equal(await figure(), false);
  const again = await saveOpeningGst(server, fresh, 1500n, 'tax', { operator: 'tester' });
  assert.ok(typeof again !== 'string');
  assert.equal(again.refused[0]!.code, 'settled');
  const booked = await inTenant(`SELECT p.external_id, p.posting_date::text AS date, a.code, x.side, x.amount::int AS amount
    FROM postings p JOIN posting_lines x ON x.tenant_id = p.tenant_id AND x.posting_id = p.id
    JOIN accounts a ON a.tenant_id = x.tenant_id AND a.id = x.account_id
    WHERE p.external_id LIKE 'acc:opening-added/%' ORDER BY x.position`, fresh);
  const move1 = { external_id: 'acc:opening-added/1', date: '2025-03-31', amount: 1500 };
  assert.deepEqual(booked, [{ ...move1, code: '820', side: 'debit' }, { ...move1, code: 'GSTUNPAID', side: 'credit' }]);
  await connected('postgres', async (client) => {
    await client.query(`WITH refused AS (INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
        VALUES ('${fresh}', gen_random_uuid(), 'opening', 'acc:opening-added/9', '2025-03-31') RETURNING id)
      INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
      SELECT '${fresh}', refused.id, x.position, a.id, x.side, 700, 'NZD' FROM refused,
        (VALUES (1, 'tax_pending', 'debit'), (2, 'tax', 'credit')) x(position, role, side)
      JOIN accounts a ON a.tenant_id = '${fresh}' AND a.role = x.role`);
    await client.query("UPDATE postings SET state = 'refused' WHERE external_id = 'acc:opening-added/9'");
  }, name);
  assert.equal(await planOpeningGst(server, fresh), undefined);
  await inTenant(`WITH later AS (INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
      VALUES ('${fresh}', gen_random_uuid(), 'invoice', 'later', 'Someone', '2025-04-01', 'NZD') RETURNING id)
    INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT '${fresh}', later.id, 1, '${sales}', 10000, 1500, 11500 FROM later`, fresh);
  assert.equal(await planOpeningGst(server, fresh), undefined);
  const first = (await listItems(server, fresh)).find(({ number }) => number === '9')!;
  const second = items.replace('9,Someone', '10,Someone').replace('115.00,15.00', '69.00,9.00');
  assert.ok(!('refused' in (await saveItems(server, fresh, Buffer.from(second), who))));
  assert.ok(!('refused' in (await removeItem(server, fresh, first.id, who))));
  const back = await planOpeningGst(server, fresh);
  assert.ok(back && !('refused' in back));
  assert.deepEqual([back.difference, back.from, back.to], [-600n, 'GSTUNPAID', '820']);
  await inTenant(`WITH bill AS (INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
      VALUES ('${fresh}', gen_random_uuid(), 'bill', 'approved', 'Someone', '2025-03-01', 'NZD') RETURNING id),
    draft AS (INSERT INTO bill_drafts (tenant_id, id, lines, created_at, approved_at)
      SELECT '${fresh}', id, '[]', now(), now() FROM bill)
    INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT '${fresh}', bill.id, 1, '${sales}', 10000, 1500, 11500 FROM bill`, fresh);
  await inTenant(`WITH sent AS (INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency, source_id)
      VALUES ('${fresh}', gen_random_uuid(), 'invoice', 'sent', 'Someone', '2025-03-01', 'NZD', 'sent-early') RETURNING id)
    INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT '${fresh}', sent.id, 1, '${sales}', 10000, 1500, 11500 FROM sent`, fresh);
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
      VALUES ('${fresh}', gen_random_uuid(), 'invoice', '${keyOf('inv', 'sent-early')}', '2025-03-01')`, fresh);
  assert.deepEqual(await planOpeningGst(server, fresh), back);
  const compared = await planItems(server, fresh, Buffer.from(second));
  assert.ok(!('refused' in compared));
  assert.deepEqual([compared.totals.receivable, compared.totals.payable], [6900n, 0n]);
  await inTenant(`WITH sent AS (INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency, source_id)
      VALUES ('${fresh}', gen_random_uuid(), 'invoice', 'unbooked', 'Someone', '2025-03-01', 'NZD', 'sent-unbooked') RETURNING id)
    INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT '${fresh}', sent.id, 1, '${sales}', 2000, 0, 2000 FROM sent`, fresh);
  const shown = await openList(server, fresh);
  assert.ok(!('refused' in shown));
  assert.deepEqual(shown.items.map(({ kind, number, gross, kept }) => [kind, number, gross, kept]), [['invoice', '10', '6900', null], ['invoice', 'unbooked', '2000', 'sent'], ['invoice', 'later', '11500', null]]);
  assert.equal(shown.compared!.totals.receivable, 8900n);
  const answered = await itemList(server, fresh);
  assert.ok(!('refused' in answered));
  assert.deepEqual(answered.items[0]!.gross, { amount: '6900', currency: 'NZD' });
  assert.deepEqual(answered.compared!.sides[0]!.file, { amount: '8900', currency: 'NZD' });
  await inTenant(`WITH foreign_money AS (INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
      VALUES ('${fresh}', gen_random_uuid(), 'opening', 'acc:opening-added/8', '2025-03-31') RETURNING id)
    INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
    SELECT '${fresh}', foreign_money.id, x.position, a.id, x.side, 700, 'USD' FROM foreign_money,
      (VALUES (1, 'tax_pending', 'credit'), (2, 'tax', 'debit')) x(position, role, side)
    JOIN accounts a ON a.tenant_id = '${fresh}' AND a.role = x.role`, fresh);
  assert.deepEqual(await planOpeningGst(server, fresh), back);
  assert.deepEqual(await planOpeningGst(server, fresh), back);
  const last = (await listItems(server, fresh)).find(({ number }) => number === '10')!;
  assert.ok(!('refused' in (await removeItem(server, fresh, last.id, who))));
  const none = await planOpeningGst(server, fresh);
  assert.ok(none && !('refused' in none));
  assert.equal(none.difference, -1500n);
  await connected('postgres', async (client) => {
    await client.query(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, reverses_posting_id)
      SELECT tenant_id, gen_random_uuid(), 'reversal', 'acc:rev/opening', posting_date, id FROM postings
      WHERE tenant_id = '${fresh}' AND external_id = 'acc:opening-added/1'`);
    await client.query(`UPDATE postings SET state = 'booked', entry_id = gen_random_uuid()
      WHERE tenant_id = '${fresh}' AND external_id = 'acc:rev/opening'`);
  }, name);
  assert.equal(await planOpeningGst(server, fresh), undefined);
});

test('the opening move and the GST account check count the same open items', async () => {
  const { fresh } = await booksWithOpening();
  const items = 'kind,number,party,date,account,code,gross,tax,supply_info\ninvoice,9,Someone,2025-03-01,200,standard_sale,115.00,15.00,';
  assert.ok(!('refused' in (await saveItems(server, fresh, Buffer.from(items), who))));
  const item = (await listItems(server, fresh))[0]!.id;
  const both = async () => {
    const move = await planOpeningGst(server, fresh);
    assert.ok(move && !('refused' in move));
    const check = await server.withTenant(fresh, (client) => unpaidTax(client, fresh, '2025-03-31'));
    return { carried: move.carried, waiting: check.map(({ id, tax }) => [id, tax]) };
  };
  assert.deepEqual(await both(), { carried: 1500n, waiting: [[item, 1500n]] });
  const untaxed = items.replace('9,Someone', '11,Someone').replace('standard_sale,115.00,15.00', 'exempt,115.00,0.00');
  assert.ok(!('refused' in (await saveItems(server, fresh, Buffer.from(untaxed), who))));
  const all = (await listItems(server, fresh)).map(({ id }) => id);
  assert.equal(all.length, 2);
  assert.deepEqual(await server.withTenant(fresh, (client) => unsettledItems(client, fresh, all)), [item]);
  const paid = randomUUID();
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
      VALUES ('${fresh}', '${paid}', 'bank', 'acc:bank/opening-day', '2025-03-31');
    INSERT INTO tax_dues (tenant_id, id, tax_row_id, posting_id, due_date, net, tax, gross, home_net, home_tax, home_gross)
    SELECT '${fresh}', gen_random_uuid(), id, '${paid}', '2025-03-31', net, tax, gross, net, tax, gross
      FROM tax_rows WHERE tenant_id = '${fresh}' AND document_id = '${item}'`, fresh);
  await postingStore(server, fresh).settle(paid, { state: 'booked', entryId: 'opening-day' });
  assert.deepEqual(await both(), { carried: 1500n, waiting: [] });
  await inTenant(`UPDATE accounts SET role = NULL WHERE tenant_id = '${fresh}' AND role = 'tax_pending'`, fresh);
  assert.deepEqual(await openingGstView(server, fresh), { needs: 'tax_pending' });
});

test('a credit note on an open bill comes off the cost and the unpaid GST, and later payments claim what is left', async () => {
  const fresh = randomUUID();
  const [gst, payable, costs, owner, clearing, opening] = Array.from({ length: 6 }, () => randomUUID());
  await inTenant(`INSERT INTO books VALUES ('${fresh}', 'third-ledger', 'NZ', 'NZD', 'Pacific/Auckland')`, fresh);
  await inTenant(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ('${fresh}', '1900-01-01', 3)`, fresh);
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role) VALUES
    ('${fresh}', '${gst}', '820', 'GST', 'liability', 'tax'),
    ('${fresh}', '${payable}', '800', 'Owing', 'liability', 'payable'),
    ('${fresh}', '${costs}', '400', 'Costs', 'expense', NULL),
    ('${fresh}', '${owner}', '900', 'Owner', 'equity', NULL),
    ('${fresh}', '${clearing}', '860', 'Clearing', 'liability', 'fx_clearing'),
    ('${fresh}', gen_random_uuid(), 'OPENING', 'Opening balances', 'equity', 'opening_balances')`, fresh);
  assert.equal(await setTax(server, fresh, given, who), true);
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
      VALUES ('${fresh}', '${opening}', 'opening', 'acc:opening/1', '2025-03-31');
    INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
      VALUES ('${fresh}', '${opening}', 1, '${costs}', 'debit', 51000, 'NZD'),
        ('${fresh}', '${opening}', 2, '${gst}', 'debit', 6000, 'NZD'),
        ('${fresh}', '${opening}', 3, '${payable}', 'credit', 57000, 'NZD'),
        ('${fresh}', '${opening}', 4, '${clearing}', 'debit', 11500, 'USD'),
        ('${fresh}', '${opening}', 5, '${payable}', 'credit', 11500, 'USD'),
        ('${fresh}', '${opening}', 6, '${costs}', 'debit', 20000, 'NZD'),
        ('${fresh}', '${opening}', 7, '${clearing}', 'credit', 20000, 'NZD')`, fresh);
  const bill = (number: string, gross: string, tax: string, code: string, supplyInfo: string, rest = ',,') =>
    `bill,${number},Supplier,2025-03-01,400,${code},${gross},${tax},${supplyInfo},${rest}`;
  const items = [
    'kind,number,party,date,account,code,gross,tax,supply_info,due_date,currency,home_value',
    bill('early', '115.00', '15.00', 'standard_purchase', 'held'),
    bill('part', '115.00', '15.00', 'standard_purchase', 'held'),
    bill('unheld', '115.00', '15.00', 'standard_purchase', 'not_held'),
    bill('full', '115.00', '15.00', 'standard_purchase', 'held'),
    bill('plain', '110.00', '0.00', 'zero_purchase', ''),
    bill('usd', '115.00', '15.00', 'standard_purchase', 'held', ',USD,200.00'),
  ].join('\n');
  const saved = await saveItems(server, fresh, Buffer.from(items), who);
  assert.ok(!('refused' in saved), JSON.stringify(saved, (_, value) => typeof value === 'bigint' ? String(value) : value));
  const ids = new Map((await listItems(server, fresh)).map((item) => [item.number, item.id]));
  const given1 = { by: { operator: 'Olive' }, now: new Date('2025-06-01T00:00:00Z') };
  const credit = (number: string, gross: string) => addCredit(server, fresh, 'bill', ids.get(number)!,
    { id: randomUUID(), number: `CN-${number}-${gross}`, date: '2025-04-01', received: undefined, reason: 'Returned', lines: [{ line: 1, gross }] }, given1);
  const refusal = async (answer: ReturnType<typeof credit>) => {
    const result = await answer;
    return result && typeof result !== 'string' && 'refused' in result ? [result.refused[0].code, result.refused[0].value] : result;
  };
  assert.deepEqual(await refusal(credit('early', '2300')), ['opening_gst', undefined]);
  const move = await planOpeningGst(server, fresh);
  assert.ok(move && !('refused' in move));
  assert.equal(typeof (await saveOpeningGst(server, fresh, move.difference, 'tax', { operator: 'tester' })), 'string');

  const book = () => inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE state = 'pending'`, fresh);
  const entries = async (number: string) => (await inTenant(`SELECT a.code, l.side, l.amount::int, l.currency FROM credit_notes c
    JOIN posting_lines l ON l.tenant_id = c.tenant_id AND l.posting_id = c.posting_id
    JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
    WHERE c.document_id = '${ids.get(number)}' ORDER BY l.position`, fresh))
    .map(({ code, side, amount, currency }) => `${side} ${code} ${amount} ${currency}`);
  const box = async () => {
    const preview = await taxReturnPreview(server, fresh, { periodEnd: '2025-09-30' }, given1.now);
    assert.ok(!('refused' in preview), JSON.stringify(preview));
    return ['11', '9'].map((each) => BigInt(preview.boxes[each]!.amount));
  };
  const pay = async (number: string, amount: string) => {
    const paid = await payOther(server, null, fresh, ids.get(number)!, { id: randomUUID(), date: '2025-04-02', account: '900', amount }, given1);
    assert.ok(paid && 'id' in paid, JSON.stringify(paid));
    await book();
  };
  const owing = async (number: string) => (await documentDetail(server, fresh, 'bill', ids.get(number)!, () => true))!.owing.amount;
  const carried = async () => (await documentDetail(server, fresh, 'bill', ids.get('early')!, () => true))!.carriedIn;
  assert.deepEqual(await carried(), { kept: null });

  assert.equal(await credit('early', '2300'), 'saved');
  await book();
  assert.deepEqual(await carried(), { kept: 'credited' });
  assert.deepEqual(await entries('early'), ['debit 800 2300 NZD', 'credit 400 2000 NZD', 'credit GSTUNPAID 300 NZD']);
  assert.deepEqual([await box(), await owing('early')], [[0n, 0n], '9200']);
  assert.deepEqual(await refusal(credit('early', '11501')), ['credit_opening', '9200']);
  await pay('early', '9200');
  assert.deepEqual(await carried(), { kept: 'paid' });
  assert.deepEqual([await box(), await owing('early')], [[9200n, 0n], '0']);

  await pay('part', '4600');
  assert.equal(await credit('part', '9200'), 'saved');
  await book();
  assert.deepEqual(await box(), [13800n, 300n]);

  await pay('unheld', '4600');
  assert.equal(await credit('unheld', '9200'), 'saved');
  await book();
  assert.deepEqual(await box(), [13800n, 300n]);

  assert.equal(await credit('full', '11500'), 'saved');
  await book();
  assert.deepEqual(await entries('full'), ['debit 800 11500 NZD', 'credit 400 10000 NZD', 'credit GSTUNPAID 1500 NZD']);
  assert.equal(await owing('full'), '0');

  assert.equal(await credit('plain', '1100'), 'saved');
  await book();
  assert.deepEqual(await entries('plain'), ['debit 800 1100 NZD', 'credit 400 1100 NZD']);

  assert.equal(await credit('usd', '2300'), 'saved');
  await book();
  assert.deepEqual(await entries('usd'), ['debit 800 2300 USD', 'credit 860 2300 USD', 'debit 860 4000 NZD', 'credit 400 3478 NZD', 'credit GSTUNPAID 522 NZD']);
  const left = await server.withTenant(fresh, async (client) => String((await unpaidTax(client, fresh, '2025-06-01'))
    .filter(({ number }) => number === 'full').reduce((sum, { tax }) => sum + tax, 0n)));
  assert.equal(left, '0');
});
