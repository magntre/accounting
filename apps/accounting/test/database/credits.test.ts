import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { codingChoices } from '../../src/bank/choices.ts';
import { openDocuments, saveCoding } from '../../src/bank/coding.ts';
import { planReversal, saveReversal } from '../../src/books/reversal.ts';
import { postingStore } from '../../src/outbox/store.ts';
import { taxReturnPreview } from '../../src/tax/returns.ts';
import { markExternal } from '../../src/tax/filing.ts';
import { addCredit, planCredit } from '../../src/documents/credits.ts';
import { undoCredit } from '../../src/documents/credit-undo.ts';
import { planBadDebt, recoverDebt, writeOffDebt } from '../../src/documents/bad-debt.ts';
import { refundThroughGateway, undoOtherPayment, undoRefund } from '../../src/documents/paid-other.ts';
import { setOff } from '../../src/documents/set-off.ts';
import { listItems, openList, removeItem } from '../../src/documents/open-items.ts';
import { documentDetail, documentList } from '../../src/documents/pages.ts';
import { heldAt } from '../../src/reports/fx-position.ts';
import { openOn } from '../../src/reports/owed.ts';
import { recordSupplyInfo, withdrawSupplyInfo } from '../../src/documents/supply-info.ts';
import { writeOffTax } from '../../src/tax/write-off.ts';
import { taxAccountCheck, unpaidTax, type UnpaidTax } from '../../src/tax/account-check.ts';
import { lastTaxed, setTax } from '../../src/tax/settings.ts';
import type { Refused } from '../../src/refusal.ts';

const summed = (documents: UnpaidTax[]) => documents.reduce((sum, { tax }) => sum + tax, 0n);

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const tenant = randomUUID();
const invoice = randomUUID();
const context = { by: { operator: 'test' }, now: new Date('2026-07-20T00:00:00Z') };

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

const inTenant = (text: string) => server.withTenant(tenant, async (client) => (await client.query(text)).rows);

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
  await inTenant(`INSERT INTO books VALUES ('${tenant}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`);
  const sales = randomUUID();
  for (const [id, code, type, role] of [
    [randomUUID(), '610', 'asset', 'receivable'],
    [sales, '200', 'income', 'sales'],
    [randomUUID(), '830', 'liability', 'tax_pending'],
  ]) {
    await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
      VALUES ('${tenant}', '${id}', '${code}', 'x', '${type}', '${role}')`);
  }
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${invoice}', 'invoice', 'INV-1', 'Example Ltd', '2026-07-01', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    VALUES ('${tenant}', '${invoice}', 1, '${sales}', 100000, 15000, 115000)`);
  await inTenant(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ('${tenant}', '1900-01-01', 3)`);
  const given = { from: '2025-04-01', basis: 'payments', filingMonths: '2', cycleEndMonth: '3' };
  assert.equal(await setTax(server, tenant, given, { by: 'test', now: context.now }), true);
  await inTenant(`INSERT INTO tax_rows (tenant_id, id, document_id, registration_id, position, direction, code,
      supply_info, currency, net, tax, gross, home_net, home_tax, home_gross)
    SELECT tenant_id, '${randomUUID()}', '${invoice}', id, 1, 'sale', 'standard_sale', 'unknown', 'NZD',
      100000, 15000, 115000, 100000, 15000, 115000 FROM tax_registrations`);
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

const note = { id: randomUUID(), number: 'CN-1', date: '2026-07-10', reason: 'Returned', lines: [{ line: 1, gross: '23000' }] };
const add = (change: Partial<typeof note> = {}) => addCredit(server, tenant, 'invoice', invoice, { ...note, ...change }, context);
const open = async (date: string) =>
  server.withTenant(tenant, async (client) => (await client.query(openOn, [tenant, date])).rows.map(({ total, paid }) => [total, paid]));

test('a credit note is booked once, and what is owed is less by it from its date', async () => {
  const written = () => inTenant(`SELECT (SELECT count(*) FROM postings)::int + (SELECT count(*) FROM posting_lines)::int + (SELECT count(*) FROM credit_notes)::int AS rows`);
  const unplanned = await written();
  assert.equal(await planCredit(server, randomUUID(), 'invoice', invoice, note, context), undefined);
  const over = await planCredit(server, tenant, 'invoice', invoice, { date: note.date, lines: [{ line: 1, gross: '115001' }] }, context);
  assert.ok(over && 'refused' in over);
  const planned = await planCredit(server, tenant, 'invoice', invoice, note, context);
  assert.ok(planned && !('refused' in planned));
  assert.deepEqual(
    planned.entries.map(({ account, side, amount }) => `${side} ${account.code} ${amount.amount}`),
    ['debit 200 20000', 'debit 830 3000', 'credit 610 23000'],
  );
  assert.deepEqual([planned.gross.amount, planned.tax.amount], ['23000', '3000']);
  assert.deepEqual(await written(), unplanned);
  assert.ok((await documentDetail(server, tenant, 'invoice', invoice, () => true))!.actions.includes('credit'));
  assert.equal(await add(), 'saved');
  assert.equal(await add(), 'unchanged');
  const changed = await add({ reason: 'Other' });
  assert.ok(typeof changed === 'object' && changed.refused[0].code === 'credit_exists');
  const other = await add({ lines: [{ line: 1, gross: '20000' }] });
  assert.ok(typeof other === 'object' && other.refused[0].code === 'credit_exists');
  const again = await add({ id: randomUUID() });
  assert.ok(typeof again === 'object' && again.refused[0].code === 'credit_number');

  const bill = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${bill}', 'bill', 'B-1', 'Example Supplies', '2026-07-01', 'NZD')`);
  assert.equal(await addCredit(server, tenant, 'invoice', bill, { ...note, id: randomUUID(), number: 'CN-B' }, context), undefined);

  const posted = await inTenant(`SELECT a.code, l.side, l.amount::int FROM postings p
    JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id
    JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
    WHERE p.kind = 'credit' ORDER BY l.position`);
  assert.deepEqual(posted.map(({ code, side, amount }) => `${side} ${code} ${amount}`), ['debit 200 20000', 'debit 830 3000', 'credit 610 23000']);

  const pending = async (date = '2026-07-20') =>
    server.withTenant(tenant, async (client) => String(summed(await unpaidTax(client, tenant, date))));
  assert.equal(await pending(), '15000');
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = '1' WHERE kind = 'credit'`);
  assert.equal(await pending(), '12000');
  assert.equal(await pending('2026-07-09'), '15000');

  assert.deepEqual(await open('2026-07-09'), [['115000', '0']]);
  assert.deepEqual(await open('2026-07-10'), [['92000', '0']]);
  const [row] = (await documentList(server, tenant, 'invoice')).documents;
  assert.deepEqual([row!.total.amount, row!.credited.amount, row!.owing.amount], ['115000', '23000', '92000']);
  const detail = (await documentDetail(server, tenant, 'invoice', invoice, () => true))!;
  assert.deepEqual(detail.credits.map(({ number, amount, tax, booked }) => [number, amount.amount, tax.amount, booked]), [['CN-1', '23000', '3000', 'booked']]);
  assert.deepEqual(detail.history.filter(({ what }) => what === 'credited').map(({ name, amount }) => [name, amount!.amount]), [['CN-1', '23000']]);
  assert.deepEqual((await listItems(server, tenant)).map(({ gross, credited }) => [gross, credited]), [['115000', '23000']]);
  assert.equal((await removeItem(server, tenant, invoice, { by: { operator: 'test' }, now: context.now }) as Refused).refused[0]!.code, 'item_credited');
  const listed = await openList(server, tenant);
  assert.ok(!('refused' in listed));
  assert.deepEqual(listed.items.map(({ kept }) => kept), ['credited']);

  assert.equal(await add({ id: randomUUID(), number: 'CN-2', lines: [{ line: 1, gross: '92000' }] }), 'saved');
  assert.deepEqual(await open('2026-07-10'), []);
  const settled = () => inTenant(`SELECT settled_on::text AS day FROM documents WHERE id = '${invoice}'`);
  assert.deepEqual(await settled(), [{ day: '2026-07-10' }]);
  await inTenant(`UPDATE postings SET state = 'refused' WHERE kind = 'credit' AND state = 'pending'`);
  assert.deepEqual(await settled(), [{ day: null }]);
  assert.deepEqual(await open('2026-07-10'), [['92000', '0']]);

});

test('a paid sent invoice is credited and refunded out of the gateway clearing account, and the refund undone', async () => {
  const [sent, paid] = [randomUUID(), randomUUID()];
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
    VALUES ('${tenant}', '${randomUUID()}', '620', 'x', 'asset', 'gateway_clearing'), ('${tenant}', '${randomUUID()}', '820', 'x', 'liability', 'tax')`);
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency, source_id)
    VALUES ('${tenant}', '${sent}', 'invoice', 'INV-S', 'Example Ltd', '2026-07-01', 'NZD', 'sent-1')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${sent}', 1, account_id, net, tax, gross FROM document_lines WHERE document_id = '${invoice}'`);
  const row = randomUUID();
  await inTenant(`INSERT INTO tax_rows (tenant_id, id, document_id, registration_id, position, direction, code,
      supply_info, currency, net, tax, gross, home_net, home_tax, home_gross)
    SELECT tenant_id, '${row}', '${sent}', registration_id, 1, direction, code, supply_info, currency, net,
      tax, gross, home_net, home_tax, home_gross FROM tax_rows WHERE document_id = '${invoice}'`);
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
    VALUES ('${tenant}', '${paid}', 'payment', 'acc:test/${paid}', '2026-07-12');
  INSERT INTO invoice_payments (tenant_id, gateway, payment_id, document_id, posting_id, paid_on, amount)
    VALUES ('${tenant}', 'card', 'p-1', '${sent}', '${paid}', '2026-07-12', 115000);
  INSERT INTO tax_dues (tenant_id, id, tax_row_id, posting_id, due_date, net, tax, gross, home_net, home_tax, home_gross)
    VALUES ('${tenant}', '${randomUUID()}', '${row}', '${paid}', '2026-07-12', 100000, 15000, 115000, 100000, 15000, 115000)`);
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = 'p' WHERE id = '${paid}'`);
  const gone = randomUUID();
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
    VALUES ('${tenant}', '${gone}', 'payment', 'acc:test/${gone}', '2026-07-11');
  INSERT INTO invoice_payments (tenant_id, gateway, payment_id, document_id, posting_id, paid_on, amount)
    VALUES ('${tenant}', 'card', 'p-0', '${sent}', '${gone}', '2026-07-11', 115000);
  INSERT INTO tax_dues (tenant_id, id, tax_row_id, posting_id, due_date, net, tax, gross, home_net, home_tax, home_gross)
    VALUES ('${tenant}', '${randomUUID()}', '${row}', '${gone}', '2026-07-11', 100000, 15000, 115000, 100000, 15000, 115000)`);
  await inTenant(`UPDATE postings SET state = 'refused' WHERE id = '${gone}'`);

  const back = { id: randomUUID(), date: '2026-07-15', account: '620', amount: '23000' };
  const refund = (change: Partial<typeof back> = {}) => refundThroughGateway(server, null, tenant, sent, { ...back, ...change }, context);
  const refusal = async (change: Partial<typeof back> = {}) => {
    const answer = await refund(change);
    return answer && 'refused' in answer ? answer.refused[0]!.code : answer;
  };
  assert.equal(await refusal(), 'not_owed');
  const actions = async () => (await documentDetail(server, tenant, 'invoice', sent, () => true))!.actions;
  assert.ok(!(await actions()).includes('refund'));
  assert.equal(await addCredit(server, tenant, 'invoice', sent, { ...note, id: randomUUID(), number: 'CN-3' }, context), 'saved');
  const takenBack = async () => {
    const [{ id }] = await inTenant(`SELECT id FROM credit_notes WHERE number = 'CN-3'`);
    const answer = await undoCredit(server, null, tenant, 'invoice', { document: sent, credit: id }, context);
    return answer && 'refused' in answer ? answer.refused[0]!.code : answer;
  };
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text
    WHERE id IN (SELECT posting_id FROM credit_notes WHERE number = 'CN-3') AND state = 'pending'`);
  assert.ok((await actions()).includes('refund'));
  await takenBack();
  assert.equal(await refusal({}), 'not_booked');
  await inTenant(`UPDATE postings SET state = 'refused' WHERE kind = 'reversal' AND state = 'pending'`);
  assert.equal(await refusal({ amount: '23001' }), 'outstanding');
  assert.equal(await refusal({ account: '200' }), 'account');
  const booked = await refund();
  assert.ok(booked && 'id' in booked, JSON.stringify(booked));
  assert.deepEqual(await refund(), booked);
  const [bank, bankAccount, upload, line] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ('${tenant}', '${bank}', '101', 'x', 'asset')`);
  await inTenant(`INSERT INTO bank_accounts (tenant_id, id, account_id, label, currency, first_date, mapping)
    VALUES ('${tenant}', '${bankAccount}', '${bank}', 'y', 'NZD', '2026-04-01', '{}')`);
  await inTenant(`INSERT INTO bank_uploads (tenant_id, id, bank_account_id, source, file_sha256)
    VALUES ('${tenant}', '${upload}', '${bankAccount}', 'file', sha256('y'))`);
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    VALUES ('${tenant}', '${line}', '${bankAccount}', '${upload}')`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount,
      currency, description) VALUES ('${tenant}', '${line}', '${bankAccount}', 1, '2026-07-15', -23000, 'NZD', 'INV-S')`);
  const smaller = randomUUID();
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    VALUES ('${tenant}', '${smaller}', '${bankAccount}', '${upload}')`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount,
      currency, description) VALUES ('${tenant}', '${smaller}', '${bankAccount}', 1, '2026-07-15', -1000, 'NZD', 'INV-S')`);
  const recorded = async (of = line) => {
    const asChoice = await codingChoices(server, tenant, of);
    assert.ok(asChoice && !('refused' in asChoice));
    return asChoice.billed?.find(({ id }) => id === sent)?.refundedFrom;
  };
  assert.equal(await recorded(), '620');
  assert.equal(await recorded(smaller), undefined);
  assert.equal(await takenBack(), 'refunded');
  assert.equal(await refusal({ amount: '100' }), 'payment_exists');

  const lines = await inTenant(`SELECT a.code, l.side, l.amount::int FROM postings p
    JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id
    JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
    WHERE p.kind = 'refund' ORDER BY a.code`);
  assert.deepEqual(lines.map(({ code, side, amount }) => `${side} ${code} ${amount}`),
    ['debit 610 23000', 'credit 620 23000', 'debit 820 3000', 'credit 830 3000']);
  const due = () => inTenant(`SELECT sum(gross)::text AS gross, sum(tax)::text AS tax FROM tax_dues x
    WHERE tax_row_id = '${row}' AND NOT EXISTS (SELECT FROM postings p WHERE p.id = x.posting_id AND p.state = 'refused')`);
  assert.deepEqual(await due(), [{ gross: '92000', tax: '12000' }]);
  assert.ok(!(await actions()).includes('refund'));

  const settle = async (kind: string) => {
    const [{ id }] = await inTenant(`SELECT id FROM postings WHERE kind = '${kind}' AND state = 'pending' AND external_id LIKE '%' || '${sent}' || '%'`);
    await postingStore(server, tenant).settle(id, { state: 'booked', entryId: id });
  };
  await settle('refund');
  const detail = (await documentDetail(server, tenant, 'invoice', sent, () => true))!;
  const shown = detail.payments.find(({ from }) => from === 'other')!;
  const asked = { document: sent, payment: shown.id! };
  assert.equal(await undoOtherPayment(server, null, tenant, asked, context), undefined);
  const undone = await undoRefund(server, null, tenant, asked, context);
  assert.ok(undone && 'id' in undone, JSON.stringify(undone));
  await settle('reversal');
  assert.equal(await recorded(), undefined);
  assert.deepEqual(await due(), [{ gross: '115000', tax: '15000' }]);
  assert.ok((await actions()).includes('refund'));

  const lost = { id: randomUUID() };
  assert.deepEqual(await refund(lost), lost);
  await inTenant(`UPDATE postings SET state = 'refused' WHERE kind = 'refund' AND state = 'pending'`);
  assert.equal(await refusal(lost), 'payment_exists');
  assert.equal(await recorded(), undefined);
  assert.ok((await actions()).includes('refund'));
  const again = { id: randomUUID() };
  assert.deepEqual(await refund(again), again);
  assert.deepEqual(await due(), [{ gross: '92000', tax: '12000' }]);

  await inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE kind = 'refund' AND state = 'pending'`);
  const takeBack = () => undoRefund(server, null, tenant, { document: sent, payment: again.id }, context);
  const first = await takeBack();
  assert.ok(first && 'id' in first, JSON.stringify(first));
  await inTenant(`UPDATE postings SET state = 'conflicted' WHERE kind = 'reversal' AND state = 'pending'`);
  const reversals = () => inTenant(`SELECT count(*)::int AS n FROM postings WHERE kind = 'reversal'`);
  const made = await reversals();
  const second = await takeBack();
  assert.ok(second && 'refused' in second, JSON.stringify(second));
  assert.equal(second.refused[0]!.code, 'conflicted');
  assert.equal(await recorded(), '620');
  assert.deepEqual(await reversals(), made);
  const further = { ...note, id: randomUUID(), number: 'CN-9', date: '2026-07-16' };
  assert.equal(await addCredit(server, tenant, 'invoice', sent, further, context), 'saved');
  const next = { id: randomUUID() };
  assert.deepEqual(await refund(next), next);
  assert.deepEqual(await inTenant(`SELECT sum(x.tax)::int AS tax FROM tax_dues x JOIN postings p ON p.id = x.posting_id
    WHERE p.kind = 'refund' AND p.state = 'pending'`), [{ tax: -3000 }]);
  assert.equal(await addCredit(server, tenant, 'invoice', sent, { ...further, id: randomUUID(), number: 'CN-10' }, context), 'saved');
  const doubtful = { id: randomUUID(), amount: '1000' };
  assert.deepEqual(await refund(doubtful), { id: doubtful.id });
  assert.equal(await recorded(smaller), '620');
  await inTenant(`UPDATE postings SET state = 'conflicted' WHERE kind = 'refund' AND state = 'pending'`);
  assert.equal(await recorded(smaller), undefined);
});

test('a credit note dated in a locked period is booked on the first open day, and a like one is pointed out', async () => {
  const locked = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${locked}', 'invoice', 'INV-P', 'Example Ltd', '2026-07-01', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${locked}', 1, account_id, net, tax, gross FROM document_lines WHERE document_id = '${invoice}'`);
  const given = { ...note, id: randomUUID(), number: 'CN-L', date: '2026-07-12' };
  const late = { ...context, lockedThrough: '2026-07-15' };
  const plan = async () => {
    const found = await planCredit(server, tenant, 'invoice', locked, given, late);
    assert.ok(found && 'entries' in found, JSON.stringify(found));
    return found;
  };
  const before = await plan();
  assert.deepEqual([before.moved?.bookedOn, before.warnings], ['2026-07-16', []]);
  const refusal = await addCredit(server, tenant, 'invoice', locked, given, late);
  assert.ok(typeof refusal === 'object' && refusal.refused[0].code === 'period_locked', JSON.stringify(refusal));
  assert.equal(await addCredit(server, tenant, 'invoice', locked, given, { ...late, bookOn: '2026-07-16' }), 'saved');
  assert.deepEqual((await plan()).warnings.map(({ code, value }) => [code, value]), [['likely_credit', 'CN-L']]);
  const other = await planCredit(server, tenant, 'invoice', locked, { date: given.date, lines: [{ line: 1, gross: '11500' }] }, late);
  assert.deepEqual(other && 'warnings' in other && other.warnings, []);
  const owed = async (date: string) =>
    (await server.withTenant(tenant, async (client) => (await client.query(openOn, [tenant, date])).rows)).find(({ id }) => id === locked)?.total;
  assert.deepEqual([await owed('2026-07-15'), await owed('2026-07-16')], ['115000', '92000']);
  const rest = { ...given, id: randomUUID(), number: 'CN-R', lines: [{ line: 1, gross: '92000' }] };
  assert.equal(await addCredit(server, tenant, 'invoice', locked, rest, { ...late, bookOn: '2026-07-16' }), 'saved');
  assert.deepEqual([await owed('2026-07-15'), await owed('2026-07-16')], ['115000', undefined]);
  assert.deepEqual(await inTenant(`SELECT posting_date::text AS booked, true_date::text AS "trueDate" FROM postings
    WHERE id = (SELECT posting_id FROM credit_notes WHERE id = '${given.id}')`), [{ booked: '2026-07-16', trueDate: '2026-07-12' }]);
});

test('an open item whose only credit note was not booked can be removed', async () => {
  const item = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${item}', 'invoice', 'INV-2', 'Example Ltd', '2026-07-01', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${item}', 1, account_id, net, tax, gross FROM document_lines WHERE document_id = '${invoice}'`);
  const lost = randomUUID();
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
    VALUES ('${tenant}', '${lost}', 'payment', 'acc:test/${lost}', '2026-07-12')`);
  await inTenant(`UPDATE postings SET state = 'refused' WHERE id = '${lost}'`);
  await inTenant(`INSERT INTO invoice_payments (tenant_id, gateway, payment_id, document_id, posting_id, paid_on, amount)
    VALUES ('${tenant}', 'card', 'p-2', '${item}', '${lost}', '2026-07-12', 115000)`);
  assert.equal(await addCredit(server, tenant, 'invoice', item, { ...note, id: randomUUID(), number: 'CN-4' }, context), 'saved');
  const remove = () => removeItem(server, tenant, item, { by: { operator: 'test' }, now: context.now });
  assert.equal((await remove() as Refused).refused[0]!.code, 'item_credited');
  await inTenant(`UPDATE postings SET state = 'conflicted' WHERE kind = 'credit' AND state = 'pending'`);
  const again = async (number: string) => {
    const answer = await addCredit(server, tenant, 'invoice', item, { ...note, id: randomUUID(), number, lines: [{ line: 1, gross: '115000' }] }, context);
    return typeof answer === 'object' ? answer.refused[0].code : answer;
  };
  assert.deepEqual([await again('CN-4'), await again('CN-5')], ['credit_number', 'credit_amount']);
  assert.equal('refused' in (await remove()), false);
});

test('a paid and credited invoice is refunded from the bank, which takes its tax back', async () => {
  const [sold, bank, bankAccount, upload] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role) VALUES
    ('${tenant}', '${bank}', '100', 'x', 'asset', NULL), ('${tenant}', '${randomUUID()}', '260', 'x', 'income', NULL),
    ('${tenant}', '${randomUUID()}', '820', 'x', 'liability', 'tax') ON CONFLICT DO NOTHING`);
  await inTenant(`INSERT INTO bank_accounts (tenant_id, id, account_id, label, currency, first_date, mapping)
    VALUES ('${tenant}', '${bankAccount}', '${bank}', 'x', 'NZD', '2026-04-01', '{}')`);
  await inTenant(`INSERT INTO bank_uploads (tenant_id, id, bank_account_id, source, file_sha256)
    VALUES ('${tenant}', '${upload}', '${bankAccount}', 'file', sha256('x'))`);
  const moved = async (amount: bigint) => {
    const line = randomUUID();
    await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
      VALUES ('${tenant}', '${line}', '${bankAccount}', '${upload}')`);
    await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount,
        currency, description) VALUES ('${tenant}', '${line}', '${bankAccount}', 1, '2026-07-05', ${amount}, 'NZD', 'x')`);
    return line;
  };
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${sold}', 'invoice', 'INV-L', 'Example Ltd', '2026-07-01', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${sold}', 1, account_id, net, tax, gross FROM document_lines WHERE document_id = '${invoice}'`);
  await inTenant(`INSERT INTO tax_rows (tenant_id, id, document_id, registration_id, position, direction, code,
      supply_info, currency, net, tax, gross, home_net, home_tax, home_gross)
    SELECT tenant_id, '${randomUUID()}', '${sold}', registration_id, 1, direction, code, supply_info, currency, net,
      tax, gross, home_net, home_tax, home_gross FROM tax_rows WHERE document_id = '${invoice}'`);
  const who = { by: { operator: 'test' }, now: context.now, maxAgeDays: 40 };
  const code = async (amount: bigint, part: object) => {
    const result = await saveCoding(server, tenant, await moved(amount), [part] as never, who);
    assert.ok('id' in result, JSON.stringify(result));
    await postingStore(server, tenant).settle(result.id, { state: 'booked', entryId: result.id });
    return result.id;
  };
  const deposit = await code(23000n, { document: sold, amount: '230.00' });
  const paid = await code(92000n, { document: sold, amount: '920.00' });
  const credited = { ...note, id: randomUUID(), number: 'CN-5', lines: [{ line: 1, gross: '23000' }] };
  assert.equal(await addCredit(server, tenant, 'invoice', sold, credited, context), 'saved');
  const offered = async (amount: bigint) => {
    const choices = await codingChoices(server, tenant, await moved(amount));
    assert.ok(choices && !('refused' in choices));
    return choices.documents.filter(({ id }) => id === sold).map(({ outstanding }) => outstanding.amount);
  };
  assert.deepEqual([await offered(-23000n), await offered(23000n)], [['23000'], []]);
  const refund = await code(-23000n, { document: sold, amount: '-230.00' });
  await assert.rejects(
    inTenant(`INSERT INTO allocations (tenant_id, match_id, position, document_id, amount)
      VALUES ('${tenant}', '${randomUUID()}', 1, '${sold}', 0)`),
    /allocations_amount_check/,
  );
  const due = () => inTenant(`SELECT sum(d.gross)::text AS gross, sum(d.tax)::text AS tax FROM tax_dues d
    JOIN tax_rows t ON t.tenant_id = d.tenant_id AND t.id = d.tax_row_id WHERE t.document_id = '${sold}'`);
  assert.deepEqual(await due(), [{ gross: '92000', tax: '12000' }]);
  assert.equal((await documentDetail(server, tenant, 'invoice', sold, () => true))!.paid.amount, '92000');

  const original = await planReversal(server, tenant, await keyOf(deposit));
  assert.ok(!('refused' in original));
  const undone = await saveReversal(server, tenant, original);
  assert.equal(typeof undone === 'object' && undone.refused[0].code, 'refunded');
  const undo = async (posting: string) => {
    const planned = await planReversal(server, tenant, await keyOf(posting));
    assert.ok(!('refused' in planned));
    const id = await saveReversal(server, tenant, planned);
    assert.ok(typeof id === 'string', JSON.stringify(id));
    await postingStore(server, tenant).settle(id, { state: 'booked', entryId: id });
  };

  const before = await boxFive();
  await code(-11500n, { account: '260', amount: '-115.00', tax: 'standard_sale' });
  assert.equal((await boxFive()) - before, -11500n);
  await undo(refund);
  await undo(paid);
  await undo(deposit);
  assert.deepEqual(await due(), [{ gross: '0', tax: '0' }]);
});

const keyOf = async (posting: string) =>
  (await inTenant(`SELECT external_id AS key FROM postings WHERE id = '${posting}'`))[0]!.key as string;

async function boxFive() {
  const preview = await taxReturnPreview(server, tenant, { periodEnd: '2026-07-31' }, context.now);
  assert.ok('boxes' in preview, JSON.stringify(preview));
  return BigInt(preview.boxes['5'].amount);
}

test('a credit on a foreign invoice needs the clearing account, and leaves less to match at the bank', async () => {
  const abroad = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${abroad}', 'invoice', 'INV-USD', 'Example Ltd', '2026-07-01', 'USD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross, home_net, home_tax, home_gross)
    SELECT tenant_id, '${abroad}', 1, id, 10000, 0, 10000, 16667, 0, 16667 FROM accounts WHERE code = '200'`);
  const held = () => server.withTenant(tenant, (client) => heldAt(client, tenant, '2026-07-20', 'NZD'));
  const uncredited = await held();
  const credit = { ...note, id: randomUUID(), number: 'CN-USD', lines: [{ line: 1, gross: '1111' }] };
  const refusal = await planCredit(server, tenant, 'invoice', abroad, credit, context);
  assert.ok(refusal && 'refused' in refusal);
  assert.equal(refusal.refused[0].code, 'no_role');
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
    VALUES ('${tenant}', '${randomUUID()}', '630', 'x', 'asset', 'fx_clearing')`);
  assert.equal(await addCredit(server, tenant, 'invoice', abroad, credit, context), 'saved');
  const [found] = await server.withTenant(tenant, (client) => openDocuments(client, tenant, [{ amount: '1', document: abroad }]));
  assert.deepEqual(found!.lines.map(({ gross, home }) => [gross, home!.gross]), [[8889n, 14815n]]);
  const book = () => inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE kind IN ('credit', 'reversal') AND state = 'pending'
    AND (id IN (SELECT posting_id FROM credit_notes WHERE id = '${credit.id}')
      OR reverses_posting_id IN (SELECT posting_id FROM credit_notes WHERE id = '${credit.id}'))`);
  await book();
  assert.notDeepEqual(await held(), uncredited);
  assert.deepEqual(await undoCredit(server, null, tenant, 'invoice', { document: abroad, credit: credit.id }, context), { id: credit.id });
  await book();
  assert.deepEqual(await held(), uncredited);
});

test('a credit note entered by mistake is undone, and nothing counts it from the day of the reversal', async () => {
  const wrong = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${wrong}', 'invoice', 'INV-U', 'Example Ltd', '2026-07-01', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${wrong}', 1, account_id, net, tax, gross FROM document_lines WHERE document_id = '${invoice}'`);
  await inTenant(`INSERT INTO tax_rows (tenant_id, id, document_id, registration_id, position, direction, code,
      supply_info, currency, net, tax, gross, home_net, home_tax, home_gross)
    SELECT tenant_id, '${randomUUID()}', '${wrong}', registration_id, 1, direction, code, supply_info, currency, net,
      tax, gross, home_net, home_tax, home_gross FROM tax_rows WHERE document_id = '${invoice}'`);
  const make = async (number: string, gross: string) => {
    const id = randomUUID();
    assert.equal(await addCredit(server, tenant, 'invoice', wrong, { ...note, id, number, lines: [{ line: 1, gross }] }, context), 'saved');
    return id;
  };
  const first = await make('CN-U1', '15000');
  const second = await make('CN-U2', '100000');
  const book = () => inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE state = 'pending'`);
  await book();
  const settled = async () => (await inTenant(`SELECT settled_on::text AS day FROM documents WHERE id = '${wrong}'`))[0]!.day;
  assert.equal(await settled(), '2026-07-10');
  const undo = (credit: string, change: Partial<typeof context & { lockedThrough: string; bookOn: string }> = {}) =>
    undoCredit(server, null, tenant, 'invoice', { document: wrong, credit, ...change }, context);
  const code = async (answer: ReturnType<typeof undo>) => {
    const found = await answer;
    return found && 'refused' in found ? found.refused[0]!.code : found;
  };
  assert.equal(await undoCredit(server, null, tenant, 'bill', { document: wrong, credit: second }, context), undefined);
  assert.equal(await undoCredit(server, null, randomUUID(), 'invoice', { document: wrong, credit: second }, context), undefined);
  const refusedFirst = await undo(first);
  assert.ok(refusedFirst && 'refused' in refusedFirst);
  assert.deepEqual([refusedFirst.refused[0]!.code, refusedFirst.refused[0]!.value], ['later_credit', second]);
  const pendingAt = async () =>
    server.withTenant(tenant, async (client) => String(summed(await unpaidTax(client, tenant, '2026-07-20'))));
  const pendingBefore = await pendingAt();
  assert.equal(await code(undo(second, { lockedThrough: '2026-07-15' })), 'period_locked');

  const late = { lockedThrough: '2026-07-15', bookOn: '2026-07-16' };
  assert.deepEqual(await undo(second, late), { id: second });
  assert.deepEqual(await undo(second, late), { id: second });
  assert.equal(await settled(), '2026-07-10');
  const lines = async () => server.withTenant(tenant, (client) => openDocuments(client, tenant, [{ amount: '1', document: wrong }]));
  assert.deepEqual(await lines(), []);
  const waiting = (await documentDetail(server, tenant, 'invoice', wrong, () => true))!;
  assert.deepEqual(waiting.credits.map(({ number, undoing }) => [number, undoing]), [['CN-U1', undefined], ['CN-U2', true]]);
  assert.ok(waiting.actions.includes('undo_credit'));
  await book();
  assert.equal(await settled(), null);
  assert.equal(BigInt(await pendingAt()) - BigInt(pendingBefore), 13043n);
  assert.deepEqual((await lines())[0]!.lines.map(({ gross, tax }) => [gross, tax]), [[100000n, 13043n]]);
  const owed = async (date: string) =>
    (await server.withTenant(tenant, async (client) => (await client.query(openOn, [tenant, date])).rows)).find(({ id }) => id === wrong)?.total;
  assert.deepEqual([await owed('2026-07-15'), await owed('2026-07-16')], [undefined, '100000']);
  const detail = (await documentDetail(server, tenant, 'invoice', wrong, () => true))!;
  assert.deepEqual(detail.credits.map(({ number }) => number), ['CN-U1']);
  assert.deepEqual(detail.history.filter(({ what }) => what === 'credit_undone').map(({ name, by, amount }) => [name, by !== null, amount!.amount]), [['CN-U2', true, '100000']]);
  assert.ok(!(await documentDetail(server, tenant, 'invoice', wrong, () => false))!.actions.includes('undo_credit'));

  assert.deepEqual(await undo(first), { id: first });
  await book();
  assert.ok(!(await documentDetail(server, tenant, 'invoice', wrong, () => true))!.actions.includes('undo_credit'));
  await make('CN-U1', '15000');

  const [moved, posted, later] = [randomUUID(), randomUUID(), randomUUID()];
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
    VALUES ('${tenant}', '${posted}', 'credit', 'acc:test/${posted}', '2026-07-11');
  INSERT INTO tax_dues (tenant_id, id, tax_row_id, posting_id, kind, due_date, net, tax, gross, home_net, home_tax, home_gross)
    SELECT tenant_id, '${randomUUID()}', id, '${posted}', 'adjustment', '2026-07-11', 0, 0, 0, 0, 0, 0
    FROM tax_rows WHERE document_id = '${invoice}';
  INSERT INTO credit_notes (tenant_id, id, document_id, number, credit_date, reason, posting_id)
    VALUES ('${tenant}', '${moved}', '${wrong}', 'CN-U3', '2026-07-11', 'Returned', '${posted}')`);
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = 'u' WHERE id = '${posted}'`);
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
    VALUES ('${tenant}', '${later}', 'payment', 'acc:test/${later}', '2026-07-12');
  INSERT INTO invoice_payments (tenant_id, gateway, payment_id, document_id, posting_id, paid_on, amount)
    VALUES ('${tenant}', 'card', 'p-u', '${wrong}', '${later}', '2026-07-12', 1)`);
  assert.equal(await code(undo(moved)), 'paid_since');
  await inTenant(`UPDATE postings SET state = 'refused' WHERE id = '${later}'`);
  const [matched, matching] = [randomUUID(), randomUUID()];
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
    VALUES ('${tenant}', '${matched}', 'set_off', 'acc:test/${matched}', '2026-07-12');
  INSERT INTO bank_matches (tenant_id, id, posting_id) VALUES ('${tenant}', '${matching}', '${matched}');
  INSERT INTO allocations (tenant_id, match_id, position, document_id, amount) VALUES ('${tenant}', '${matching}', 1, '${wrong}', 1)`);
  assert.equal(await code(undo(moved)), 'paid_since');
});

test('a bill credit note is undone despite money paid before it, or after it when it moved no tax', async () => {
  const [bill, payable, credit, posting, before, after] = Array.from({ length: 6 }, () => randomUUID());
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
    VALUES ('${tenant}', '${payable}', '800', 'x', 'liability', 'payable')`);
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${bill}', 'bill', 'B-U', 'Example Supplies', '2026-07-01', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${bill}', 1, account_id, net, tax, gross FROM document_lines WHERE document_id = '${invoice}'`);
  const paid = async (id: string, date: string) => {
    const match = randomUUID();
    await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
      VALUES ('${tenant}', '${id}', 'set_off', 'acc:test/${id}', '${date}');
    INSERT INTO bank_matches (tenant_id, id, posting_id) VALUES ('${tenant}', '${match}', '${id}');
    INSERT INTO allocations (tenant_id, match_id, position, document_id, amount) VALUES ('${tenant}', '${match}', 1, '${bill}', 1)`);
    await inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE id = '${id}'`);
  };
  await paid(before!, '2026-07-05');
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
    VALUES ('${tenant}', '${posting}', 'credit', 'acc:test/${posting}', '2026-07-10');
  INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
    SELECT tenant_id, '${posting}', CASE role WHEN 'payable' THEN 1 ELSE 2 END, id,
      CASE role WHEN 'payable' THEN 'debit' ELSE 'credit' END, 23000, 'NZD' FROM accounts WHERE role IN ('payable', 'sales');
  INSERT INTO credit_notes (tenant_id, id, document_id, number, credit_date, reason, posting_id)
    VALUES ('${tenant}', '${credit}', '${bill}', 'CN-B1', '2026-07-10', 'Returned', '${posting}');
  INSERT INTO credit_lines (tenant_id, credit_id, document_id, position, net, tax, gross)
    VALUES ('${tenant}', '${credit}', '${bill}', 1, 20000, 3000, 23000)`);
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE id = '${posting}'`);
  await paid(after!, '2026-07-12');
  assert.deepEqual(await undoCredit(server, null, tenant, 'bill', { document: bill!, credit: credit! }, context), { id: credit });
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE reverses_posting_id = '${posting}'`);
  const [found] = await server.withTenant(tenant, async (client) => (await client.query(openOn, [tenant, '2026-07-20'])).rows.filter(({ id }) => id === bill));
  assert.equal(found.total, '115000');
});

test('a credit on a paid foreign bill books the GST given back at the rate of the bill', async () => {
  const [bill, row, billed, paid] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role) VALUES
    ('${tenant}', '${randomUUID()}', '800', 'x', 'liability', 'payable'), ('${tenant}', '${randomUUID()}', '400', 'x', 'expense', NULL) ON CONFLICT DO NOTHING`);
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${bill}', 'bill', 'B-USD', 'Example Supplies', '2026-07-01', 'USD')`);
  await inTenant(`INSERT INTO bill_drafts (tenant_id, id, lines, created_at, approved_at)
    VALUES ('${tenant}', '${bill}', '[]', now(), now())`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross, home_net, home_tax, home_gross)
    SELECT tenant_id, '${bill}', 1, id, 10000, 1500, 11500, 16667, 2500, 19167 FROM accounts WHERE code = '400'`);
  await inTenant(`INSERT INTO tax_rows (tenant_id, id, document_id, registration_id, position, direction, code,
      supply_info, currency, net, tax, gross, home_net, home_tax, home_gross)
    SELECT tenant_id, '${row}', '${bill}', id, 1, 'purchase', 'standard_purchase', 'held', 'USD',
      10000, 1500, 11500, 16667, 2500, 19167 FROM tax_registrations`);
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES
    ('${tenant}', '${billed}', 'bill', 'acc:bill/${bill}/1', '2026-07-01'),
    ('${tenant}', '${paid}', 'payment', 'acc:test/${paid}', '2026-07-05');
  INSERT INTO invoice_payments (tenant_id, gateway, payment_id, document_id, posting_id, paid_on, amount, home_released)
    VALUES ('${tenant}', 'card', 'p-usd', '${bill}', '${paid}', '2026-07-05', 11500, 19167);
  INSERT INTO tax_dues (tenant_id, id, tax_row_id, posting_id, due_date, net, tax, gross, home_net, home_tax, home_gross)
    VALUES ('${tenant}', '${randomUUID()}', '${row}', '${paid}', '2026-07-05', 10000, 1500, 11500, 16667, 2500, 19167)`);
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE id IN ('${billed}', '${paid}')`);
  const credit = { ...note, id: randomUUID(), number: 'CN-P', date: '2026-07-19', lines: [{ line: 1, gross: '2300' }] };
  const reached = () => server.withTenant(tenant, (client) => lastTaxed(client, tenant));
  const earlier = await reached();
  assert.ok(earlier! < credit.date);
  assert.equal(await addCredit(server, tenant, 'bill', bill, credit, context), 'saved');
  assert.equal(await reached(), credit.date);
  const booked = await inTenant(`SELECT a.code, l.side, l.amount::int, l.currency FROM credit_notes c
    JOIN posting_lines l ON l.tenant_id = c.tenant_id AND l.posting_id = c.posting_id
    JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
    WHERE c.id = '${credit.id}' ORDER BY l.position`);
  assert.deepEqual(booked.map(({ code, side, amount, currency }) => `${side} ${code} ${amount} ${currency}`), [
    'debit 800 2300 USD', 'credit 630 2300 USD', 'debit 630 3833 NZD', 'credit 400 3333 NZD', 'credit 830 500 NZD',
    'debit 830 500 NZD', 'credit 820 500 NZD',
  ]);
  assert.deepEqual(await inTenant(`SELECT tax::int, gross::int, home_tax::int, home_gross::int FROM tax_dues
    WHERE tax_row_id = '${row}' AND kind = 'adjustment'`), [{ tax: 300, gross: 300, home_tax: 500, home_gross: 500 }]);
  const book = () => inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE state = 'pending'`);
  await book();
  assert.deepEqual(await undoCredit(server, null, tenant, 'bill', { document: bill, credit: credit.id }, context), { id: credit.id });
  assert.equal(await reached(), credit.date);
  await book();
  assert.equal(await reached(), earlier);
  assert.equal(await addCredit(server, tenant, 'bill', bill, { ...credit, id: randomUUID(), number: 'CN-P2', date: note.date }, context), 'saved');
});

test('a refund of a foreign invoice is saved with the home value it gives back, which only the database can refuse', async () => {
  const [{ id: abroad }] = (await inTenant(`SELECT id FROM documents WHERE number = 'INV-USD'`)) as [{ id: string }];
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
    VALUES ('${tenant}', '${randomUUID()}', '840', 'x', 'expense', 'fx_result')`);
  const code = async (amount: number, part: object) => {
    const line = randomUUID();
    await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
      SELECT tenant_id, '${line}', bank_account_id, id FROM bank_uploads LIMIT 1`);
    await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
        description) SELECT tenant_id, id, bank_account_id, 1, '2026-07-12', ${amount}, 'NZD', 'x'
      FROM bank_lines WHERE id = '${line}'`);
    const saved = await saveCoding(server, tenant, line, [{ document: abroad, ...part }] as never, { ...context, maxAgeDays: 40 });
    assert.ok('id' in saved, JSON.stringify(saved));
    await postingStore(server, tenant).settle(saved.id, { state: 'booked', entryId: saved.id });
  };
  const credited = async (number: string) => {
    const credit = { ...note, id: randomUUID(), number, date: '2026-07-12', lines: [{ line: 1, gross: '1111' }] };
    assert.equal(await addCredit(server, tenant, 'invoice', abroad, credit, context), 'saved');
  };
  await credited('CN-USD-2');
  await code(14000, { amount: '140.00', settles: '88.89' });
  await credited('CN-USD-3');
  await code(-2000, { amount: '-20.00', settles: '-11.11' });
  assert.deepEqual(await inTenant(`SELECT amount::int, home_released::int FROM allocations
    WHERE document_id = '${abroad}' ORDER BY amount DESC`),
    [{ amount: 8889, home_released: 14815 }, { amount: -1111, home_released: -1852 }]);
});

test('a credit of money paid on tax not yet claimed follows the tax invoice, the undo and a write-off', async () => {
  const box = async () => {
    const preview = await taxReturnPreview(server, tenant, { periodEnd: '2026-07-31' }, context.now);
    assert.ok(!('refused' in preview));
    return BigInt(preview.boxes['11']!.amount);
  };
  const book = () => inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE state = 'pending'`);
  const creditedBill = async (number: string, paidOn = '2026-07-05', creditedOn = note.date) => {
    const billedOn = `${paidOn.slice(0, 8)}01`;
    const [bill, row, billed, paid, due] = Array.from({ length: 5 }, () => randomUUID());
    await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
      VALUES ('${tenant}', '${bill}', 'bill', '${number}', 'Example Supplies', '${billedOn}', 'NZD')`);
    await inTenant(`INSERT INTO bill_drafts (tenant_id, id, lines, created_at, approved_at)
      VALUES ('${tenant}', '${bill}', '[]', now(), now())`);
    await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
      SELECT tenant_id, '${bill}', 1, id, 10000, 1500, 11500 FROM accounts WHERE code = '400'`);
    await inTenant(`INSERT INTO tax_rows (tenant_id, id, document_id, registration_id, position, direction, code,
        supply_info, currency, net, tax, gross, home_net, home_tax, home_gross)
      SELECT tenant_id, '${row}', '${bill}', id, 1, 'purchase', 'standard_purchase', 'not_held', 'NZD',
        10000, 1500, 11500, 10000, 1500, 11500 FROM tax_registrations`);
    await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES
      ('${tenant}', '${billed}', 'bill', 'acc:bill/${bill}/1', '${billedOn}'),
      ('${tenant}', '${paid}', 'payment', 'acc:test/${paid}', '${paidOn}');
    INSERT INTO invoice_payments (tenant_id, gateway, payment_id, document_id, posting_id, paid_on, amount, home_released)
      VALUES ('${tenant}', 'card', '${number}', '${bill}', '${paid}', '${paidOn}', 11500, 11500);
    INSERT INTO tax_dues (tenant_id, id, tax_row_id, posting_id, due_date, net, tax, gross, home_net, home_tax, home_gross)
      VALUES ('${tenant}', '${due}', '${row}', '${paid}', '${paidOn}', 10000, 1500, 11500, 10000, 1500, 11500)`);
    await book();
    const credit = { ...note, id: randomUUID(), number: `CN-${number}`, date: creditedOn, lines: [{ line: 1, gross: '2300' }] };
    assert.equal(await addCredit(server, tenant, 'bill', bill!, credit, context), 'saved');
    await book();
    return { bill: bill!, due: due!, credit };
  };
  const invoiced = (document: string, heldOn: string) => recordSupplyInfo(server, tenant, { document, heldOn, ...context });
  const undone = async ({ bill, credit }: { bill: string; credit: { id: string } }) => {
    assert.deepEqual(await undoCredit(server, null, tenant, 'bill', { document: bill, credit: credit.id }, context), { id: credit.id });
    await book();
  };

  let before = await box();
  const late = await creditedBill('B-LATE');
  assert.equal(await box(), before);
  const second = { ...late.credit, id: randomUUID(), number: 'CN-B-LATE-2' };
  assert.deepEqual(await addCredit(server, tenant, 'bill', late.bill, second, context), 'saved');
  await book();
  await invoiced(late.bill, '2026-07-15');
  assert.equal(await box(), before + 6900n);
  await undone({ bill: late.bill, credit: second });
  assert.equal(await box(), before + 9200n);
  await undone(late);
  assert.equal(await box(), before + 11500n);

  before = await box();
  const first = await creditedBill('B-FIRST');
  await undone(first);
  await invoiced(first.bill, '2026-07-15');
  assert.equal(await box(), before + 11500n);

  before = await box();
  const early = await creditedBill('B-EARLY');
  await invoiced(early.bill, '2026-07-08');
  assert.equal(await box(), before + 9200n);
  await withdrawSupplyInfo(server, tenant, { document: early.bill, ...context });
  assert.equal(await box(), before);

  before = await box();
  const split = await creditedBill('B-SPLIT', '2026-05-05');
  await invoiced(split.bill, '2026-05-08');
  assert.equal(await box(), before - 2300n);
  const same = await creditedBill('B-SAME', '2026-05-05', '2026-05-20');
  await invoiced(same.bill, '2026-05-08');
  before = await box();
  for (const end of ['2025-05-31', '2025-07-31', '2025-09-30', '2025-11-30', '2026-01-31', '2026-03-31', '2026-05-31']) {
    const marked = await markExternal(server, tenant, end, context);
    assert.ok(marked && 'id' in marked, `${end}: ${JSON.stringify(marked)}`);
  }
  assert.equal(await box(), before);
  for (const { bill } of [split, same]) {
    const withdrawn = await withdrawSupplyInfo(server, tenant, { document: bill, ...context });
    assert.ok(withdrawn && 'refused' in withdrawn);
    assert.equal(withdrawn.refused[0]!.code, 'claimed');
  }
  assert.equal(await box(), before);

  const written = await creditedBill('B-OFF');
  const off = { id: randomUUID(), due: written.due, reason: 'No invoice' };
  assert.deepEqual(await writeOffTax(server, null, tenant, written.bill, off, context), { id: off.id });
  await book();
  const posted = await inTenant(`SELECT l.amount::int FROM tax_write_offs w JOIN posting_lines l
    ON l.tenant_id = w.tenant_id AND l.posting_id = w.posting_id AND l.side = 'debit' WHERE w.id = '${off.id}'`);
  assert.deepEqual(posted, [{ amount: 1200 }]);
  const { history } = (await documentDetail(server, tenant, 'bill', written.bill, () => true))!;
  assert.equal(history.find(({ what }) => what === 'tax_written_off')?.amount?.amount, '1200');
  const again = await addCredit(server, tenant, 'bill', written.bill, { ...written.credit, id: randomUUID(), number: 'CN-2' }, context);
  assert.ok(again && typeof again !== 'string' && 'refused' in again);
  assert.equal(again.refused[0]!.code, 'not-built');
  const kept = await undoCredit(server, null, tenant, 'bill', { document: written.bill, credit: written.credit.id }, context);
  assert.ok(kept && 'refused' in kept);
  assert.equal(kept.refused[0]!.code, 'written_off');
  await invoiced(written.bill, '2026-07-15');
  assert.equal(await box(), before);

  const clashed = await creditedBill('B-CLASH');
  const clash = { document: clashed.bill, credit: clashed.credit.id };
  assert.deepEqual(await undoCredit(server, null, tenant, 'bill', clash, context), { id: clashed.credit.id });
  await inTenant(`UPDATE postings SET state = 'conflicted' WHERE state = 'pending' AND kind = 'reversal'`);
  const rest = { id: randomUUID(), due: clashed.due, reason: 'No invoice' };
  assert.deepEqual(await writeOffTax(server, null, tenant, clashed.bill, rest, context), { id: rest.id });
  assert.deepEqual(await inTenant(`SELECT l.amount::int FROM tax_write_offs w JOIN posting_lines l
    ON l.tenant_id = w.tenant_id AND l.posting_id = w.posting_id AND l.side = 'debit' WHERE w.id = '${rest.id}'`), [{ amount: 1200 }]);
});

test('a set-off in another currency keeps what each bill gives up and books the difference, which only the database holds', async () => {
  const [bill, billed] = [randomUUID(), randomUUID()];
  const [{ id: credited }] = (await inTenant(`SELECT id FROM documents WHERE number = 'B-USD'`)) as [{ id: string }];
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${bill}', 'bill', 'B-USD-2', 'Example Supplies', '2026-07-02', 'USD')`);
  await inTenant(`INSERT INTO bill_drafts (tenant_id, id, lines, created_at, approved_at)
    VALUES ('${tenant}', '${bill}', '[]', now(), now())`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross, home_net, home_tax, home_gross)
    SELECT tenant_id, '${bill}', 1, id, 5000, 750, 5750, 8696, 1304, 10000 FROM accounts WHERE code = '400'`);
  await inTenant(`INSERT INTO tax_rows (tenant_id, id, document_id, registration_id, position, direction, code,
      supply_info, currency, net, tax, gross, home_net, home_tax, home_gross)
    SELECT tenant_id, '${randomUUID()}', '${bill}', id, 1, 'purchase', 'standard_purchase', 'held', 'USD',
      5000, 750, 5750, 8696, 1304, 10000 FROM tax_registrations`);
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
    VALUES ('${tenant}', '${billed}', 'bill', 'acc:bill/${bill}/1', '2026-07-02')`);
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE id = '${billed}'`);
  const match = randomUUID();
  await inTenant(`INSERT INTO bank_matches (tenant_id, id, posting_id)
    SELECT tenant_id, '${match}', posting_id FROM invoice_payments WHERE payment_id = 'p-usd'`);
  await inTenant(`INSERT INTO allocations (tenant_id, match_id, position, document_id, amount, home_released)
    VALUES ('${tenant}', '${match}', 1, '${credited}', 11500, 19167)`);
  const asked = { id: randomUUID(), date: '2026-07-12', from: credited, amount: '2300' };
  assert.deepEqual(await setOff(server, null, tenant, bill, asked, context), { id: asked.id });
  const booked = await inTenant(`SELECT a.code, l.side, l.amount::int, l.currency FROM bank_matches m
    JOIN posting_lines l ON l.tenant_id = m.tenant_id AND l.posting_id = m.posting_id
    JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
    WHERE m.id = '${asked.id}' ORDER BY l.position`);
  assert.deepEqual(booked.map(({ code, side, amount, currency }) => `${side} ${code} ${amount} ${currency}`), [
    'debit 800 2300 USD', 'credit 830 522 NZD', 'debit 820 522 NZD', 'credit 800 2300 USD',
    'debit 630 167 NZD', 'credit 840 167 NZD',
  ]);
  assert.deepEqual(await inTenant(`SELECT amount::int, home_released::int FROM allocations
    WHERE match_id = '${asked.id}' ORDER BY position`),
    [{ amount: 2300, home_released: 4000 }, { amount: -2300, home_released: -3833 }]);
  assert.deepEqual(await inTenant(`SELECT net::int, tax::int, home_net::int, home_tax::int FROM tax_dues
    WHERE posting_id = (SELECT posting_id FROM bank_matches WHERE id = '${asked.id}')`),
    [{ net: 2000, tax: 300, home_net: 3478, home_tax: 522 }]);
});

test('on the payments basis a bad debt takes its GST off tax pending and claims nothing back', async () => {
  const [bad, account] = [randomUUID(), randomUUID()];
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ('${tenant}', '${account}', '470', 'Bad debts', 'expense')`);
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${bad}', 'invoice', 'INV-BAD', 'Chris', '2026-07-01', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT '${tenant}', '${bad}', 1, id, 10000, 1500, 11500 FROM accounts WHERE code = '200'`);
  await inTenant(`INSERT INTO tax_rows (tenant_id, id, document_id, registration_id, position, direction, code,
      supply_info, currency, net, tax, gross, home_net, home_tax, home_gross)
    SELECT tenant_id, '${randomUUID()}', '${bad}', id, 1, 'sale', 'standard_sale', 'unknown', 'NZD',
      10000, 1500, 11500, 10000, 1500, 11500 FROM tax_registrations`);
  const asked = { id: randomUUID(), date: '2026-07-15', amount: 11500n, account: '470', reason: 'gave up hope of payment' };
  const plan = await planBadDebt(server, tenant, bad, { date: asked.date, account: '470' }, context);
  assert.ok(plan && !('refused' in plan));
  assert.deepEqual([plan.most.amount, plan.gross.amount, plan.tax.amount, plan.gstClaimed.amount], ['11500', '11500', '1500', '0']);
  const shown = async () => (await documentDetail(server, tenant, 'invoice', bad, () => true))!;
  assert.ok((await shown()).actions.includes('write_off_debt'));
  assert.equal(await writeOffDebt(server, tenant, bad, asked, context), 'saved');
  const written = await inTenant(`SELECT a.code, l.side, l.amount::int, (SELECT count(*)::int FROM tax_dues d WHERE d.posting_id = c.posting_id) AS dues
    FROM credit_notes c JOIN posting_lines l ON l.posting_id = c.posting_id JOIN accounts a ON a.id = l.account_id
    WHERE c.id = '${asked.id}' ORDER BY l.position`);
  assert.deepEqual(written.map(({ code, side, amount, dues }) => `${side} ${code} ${amount} ${dues}`), ['debit 470 10000 0', 'debit 830 1500 0', 'credit 610 11500 0']);
  assert.deepEqual(plan.entries.map(({ account, side, amount }) => `${side} ${account.code} ${amount.amount} 0`), written.map(({ code, side, amount, dues }) => `${side} ${code} ${amount} ${dues}`));
  const after = await shown();
  assert.deepEqual([after.credits.map(({ kind }) => kind), after.actions.includes('write_off_debt')], [['bad_debt'], false]);
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE state = 'pending'`);
  const back = { id: randomUUID(), writeOff: asked.id, date: '2026-07-20', amount: 2300n };
  assert.equal(await recoverDebt(server, tenant, bad, back, context), 'saved');
  const restored = await inTenant(`SELECT a.code, l.side, l.amount::int, (SELECT count(*)::int FROM tax_dues d WHERE d.posting_id = c.posting_id) AS dues
    FROM credit_notes c JOIN posting_lines l ON l.posting_id = c.posting_id JOIN accounts a ON a.id = l.account_id
    WHERE c.id = '${back.id}' ORDER BY l.position`);
  assert.deepEqual(restored.map(({ code, side, amount, dues }) => `${side} ${code} ${amount} ${dues}`), ['credit 470 2000 0', 'credit 830 300 0', 'debit 610 2300 0']);
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE state = 'pending'`);
  const [match, paid] = [randomUUID(), randomUUID()];
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
      VALUES ('${tenant}', '${paid}', 'set_off', 'acc:test/${paid}', '2026-07-21');
    INSERT INTO bank_matches (tenant_id, id, posting_id) VALUES ('${tenant}', '${match}', '${paid}');
    INSERT INTO allocations (tenant_id, match_id, position, document_id, amount) VALUES ('${tenant}', '${match}', 1, '${bad}', 1)`);
  const kept = await undoCredit(server, null, tenant, 'invoice', { document: bad, credit: back.id }, context);
  assert.ok(kept && 'refused' in kept);
  assert.equal(kept.refused[0].message, 'money has been counted against what this recovery restored: undo that payment first');
  await inTenant(`UPDATE postings SET state = 'refused' WHERE id = '${paid}' AND state = 'pending'`);
  const through = randomUUID();
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
      VALUES ('${tenant}', '${through}', 'set_off', 'acc:test/${through}', '2026-07-22');
    INSERT INTO invoice_payments (tenant_id, gateway, payment_id, document_id, posting_id, paid_on, amount)
      VALUES ('${tenant}', 'card', 'p-bad', '${bad}', '${through}', '2026-07-22', 1)`);
  const still = await undoCredit(server, null, tenant, 'invoice', { document: bad, credit: back.id }, context);
  assert.ok(still && 'refused' in still);
  assert.equal(still.refused[0].code, 'paid_since');
});

test('the credit that closes an invoice moves the cent its payments left, lists it, and is undone and booked again', async () => {
  const halfPaid = async (number: string, source: string, codes: string[]) => {
  const sent = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency, source_id)
    VALUES ('${tenant}', '${sent}', 'invoice', '${number}', 'Example Ltd', '2026-07-01', 'NZD', '${source}')`);
  for (const [index, code] of codes.entries()) {
    const position = index + 1;
    const [row, paid] = [randomUUID(), randomUUID()];
    await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
      SELECT tenant_id, '${sent}', ${position}, id, 87, 13, 100 FROM accounts WHERE code = '200'`);
    await inTenant(`INSERT INTO tax_rows (tenant_id, id, document_id, registration_id, position, direction, code,
        supply_info, currency, net, tax, gross, home_net, home_tax, home_gross)
      SELECT tenant_id, '${row}', '${sent}', id, ${position}, 'sale', '${code}', 'unknown', 'NZD', 87, 13, 100, 87, 13, 100
      FROM tax_registrations`);
    await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
      VALUES ('${tenant}', '${paid}', 'payment', 'acc:test/${paid}', '2026-07-05');
    INSERT INTO invoice_payments (tenant_id, gateway, payment_id, document_id, posting_id, paid_on, amount)
      VALUES ('${tenant}', 'card', '${source}-${position}', '${sent}', '${paid}', '2026-07-05', 50);
    INSERT INTO tax_dues (tenant_id, id, tax_row_id, posting_id, due_date, net, tax, gross, home_net, home_tax, home_gross)
      VALUES ('${tenant}', '${randomUUID()}', '${row}', '${paid}', '2026-07-05', 44, 6, 50, 44, 6, 50)`);
  }
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE state = 'pending'`);
  return sent;
  };
  const sent = await halfPaid('INV-CENT', 'sent-cent', ['standard_sale', 'standard_sale']);
  const credit = { ...note, id: randomUUID(), number: 'CN-CENT', lines: [{ line: 2, gross: '100' }] };
  const planned = await planCredit(server, tenant, 'invoice', sent, credit, context);
  assert.ok(planned && !('refused' in planned), JSON.stringify(planned));
  assert.deepEqual(planned.closing, { tax: { amount: '1', currency: 'NZD' }, box: false, periodEnd: '2026-07-31', filed: false });
  assert.equal(await addCredit(server, tenant, 'invoice', sent, credit, context), 'saved');
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE state = 'pending'`);
  const lines = await inTenant(`SELECT a.code, l.side, l.amount::int FROM credit_notes c
    JOIN posting_lines l ON l.tenant_id = c.tenant_id AND l.posting_id = c.posting_id
    JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
    WHERE c.id = '${credit.id}' ORDER BY l.position`);
  assert.deepEqual(lines.map(({ code, side, amount }) => `${side} ${code} ${amount}`),
    ['debit 200 87', 'debit 830 13', 'debit 830 1', 'credit 820 1', 'credit 610 100']);
  const counted = () => inTenant(`SELECT sum(d.gross)::int AS gross, sum(d.tax)::int AS tax FROM tax_dues d
    JOIN tax_rows t ON t.id = d.tax_row_id WHERE t.document_id = '${sent}'`);
  assert.deepEqual(await counted(), [{ gross: 100, tax: 13 }]);
  const checked = async () => {
    const check = await taxAccountCheck(server, {} as never, tenant, '2026-07-20');
    assert.ok(check && !('refused' in check), JSON.stringify(check));
    return (check.closingRounding ?? []).map((row) => [row.number, row.credit, row.amount.amount]);
  };
  assert.deepEqual(await checked(), [['INV-CENT', 'CN-CENT', '1']]);
  const [shown] = (await documentDetail(server, tenant, 'invoice', sent, () => true))!.credits;
  assert.deepEqual(shown!.closing, { tax: { amount: '1', currency: 'NZD' }, box: false });
  const mixed = await halfPaid('INV-BOX', 'sent-box', ['zero_sale', 'standard_sale']);
  const boxed = { ...credit, id: randomUUID(), number: 'CN-BOX' };
  const seen = await planCredit(server, tenant, 'invoice', mixed, boxed, context);
  assert.ok(seen && !('refused' in seen), JSON.stringify(seen));
  assert.equal(seen.closing?.box, true);
  assert.equal(await addCredit(server, tenant, 'invoice', mixed, boxed, context), 'saved');
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE state = 'pending'`);
  assert.deepEqual(await checked(), [['INV-CENT', 'CN-CENT', '1']]);

  assert.deepEqual(await undoCredit(server, null, tenant, 'invoice', { document: sent, credit: credit.id }, context), { id: credit.id });
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE state = 'pending'`);
  assert.deepEqual(await counted(), [{ gross: 100, tax: 12 }]);
  assert.deepEqual(await checked(), []);
  const later = { ...context, lockedThrough: '2026-07-15' };
  const again = { ...credit, id: randomUUID(), number: 'CN-CENT-2' };
  const moved = await planCredit(server, tenant, 'invoice', sent, again, later);
  assert.ok(moved && !('refused' in moved), JSON.stringify(moved));
  assert.deepEqual([moved.moved?.bookedOn, moved.closing?.periodEnd, moved.closing?.filed], ['2026-07-16', '2026-07-31', false]);
  assert.equal(await addCredit(server, tenant, 'invoice', sent, again, { ...later, bookOn: '2026-07-16' }), 'saved');
  assert.deepEqual(await counted(), [{ gross: 100, tax: 13 }]);
  assert.deepEqual(await inTenant(`SELECT DISTINCT d.due_date::text AS day, p.posting_date::text AS booked FROM tax_dues d
    JOIN credit_notes c ON c.posting_id = d.posting_id JOIN postings p ON p.id = c.posting_id WHERE c.id = '${again.id}'`),
    [{ day: '2026-07-10', booked: '2026-07-16' }]);

  const september = { ...context, now: new Date('2026-09-20T00:00:00Z') };
  const settle = () => inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE state = 'pending'`);
  await settle();
  assert.deepEqual(await undoCredit(server, null, tenant, 'invoice', { document: sent, credit: again.id }, september), { id: again.id });
  await settle();
  await inTenant(`INSERT INTO tax_returns (tenant_id, id, registration_id, period_start, period_end, state)
    SELECT tenant_id, '${randomUUID()}', id, '2026-06-01', '2026-07-31', 'external' FROM tax_registrations`);
  const recorded = () => inTenant('SELECT row_to_json(r)::text AS row FROM tax_returns r ORDER BY 1');
  const before = await recorded();
  const after = { ...credit, id: randomUUID(), number: 'CN-CENT-3', date: '2026-08-05' };
  const periods: unknown[] = [];
  for (const asked of [{ ...after, date: '2026-07-10' }, after]) {
    const plan = await planCredit(server, tenant, 'invoice', sent, asked, september);
    assert.ok(plan && !('refused' in plan), JSON.stringify(plan));
    periods.push([plan.closing?.periodEnd, plan.closing?.filed]);
  }
  assert.deepEqual(periods, [['2026-07-31', true], ['2026-09-30', false]]);
  assert.equal(await addCredit(server, tenant, 'invoice', sent, after, september), 'saved');
  assert.deepEqual(await recorded(), before);
  assert.deepEqual(await inTenant(`SELECT DISTINCT d.due_date::text AS day FROM tax_dues d
    JOIN credit_notes c ON c.posting_id = d.posting_id WHERE c.id = '${after.id}'`), [{ day: '2026-08-05' }]);
});

test('a foreign invoice is written off at what the books carry, and the stored write-off and recovery hold that value', async () => {
  const bad = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${bad}', 'invoice', 'INV-USD-BAD', 'Example Ltd', '2026-07-01', 'USD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross, home_net, home_tax, home_gross)
    SELECT tenant_id, '${bad}', 1, id, 10000, 1500, 11500, 16667, 2500, 19167 FROM accounts WHERE code = '200'`);
  await inTenant(`INSERT INTO tax_rows (tenant_id, id, document_id, registration_id, position, direction, code,
      supply_info, currency, net, tax, gross, home_net, home_tax, home_gross)
    SELECT tenant_id, '${randomUUID()}', '${bad}', id, 1, 'sale', 'standard_sale', 'unknown', 'USD',
      10000, 1500, 11500, 16667, 2500, 19167 FROM tax_registrations`);
  const unheld = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${unheld}', 'invoice', 'INV-USD-NOVALUE', 'Example Ltd', '2026-07-01', 'USD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${unheld}', 1, id, 10000, 0, 10000 FROM accounts WHERE code = '200'`);
  assert.ok(!(await documentDetail(server, tenant, 'invoice', unheld, () => true))!.actions.includes('write_off_debt'));
  assert.ok((await documentDetail(server, tenant, 'invoice', bad, () => true))!.actions.includes('write_off_debt'));
  const plan = await planBadDebt(server, tenant, bad, { date: '2026-07-15', account: '470' }, context);
  assert.ok(plan && !('refused' in plan));
  assert.deepEqual([plan.tax, plan.gstClaimed], [{ amount: '1500', currency: 'USD' }, { amount: '0', currency: 'NZD' }]);
  assert.deepEqual(plan.entries.map(({ side, amount }) => `${side} ${amount.amount} ${amount.currency}`),
    ['debit 16667 NZD', 'debit 2500 NZD', 'debit 11500 USD', 'credit 19167 NZD', 'credit 11500 USD']);
  const asked = { id: randomUUID(), date: '2026-07-15', amount: 11500n, account: '470', reason: 'gave up hope of payment' };
  assert.equal(await writeOffDebt(server, tenant, bad, asked, context), 'saved');
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE state = 'pending'`);
  const back = { id: randomUUID(), writeOff: asked.id, date: '2026-07-20', amount: 3000n };
  assert.equal(await recoverDebt(server, tenant, bad, back, context), 'saved');
  assert.deepEqual(await inTenant(`SELECT gross::int, home_net::int, home_tax::int, home_gross::int FROM credit_lines
    WHERE document_id = '${bad}' ORDER BY gross DESC`), [
    { gross: 11500, home_net: 16667, home_tax: 2500, home_gross: 19167 },
    { gross: -3000, home_net: -4348, home_tax: -652, home_gross: -5000 },
  ]);
});
