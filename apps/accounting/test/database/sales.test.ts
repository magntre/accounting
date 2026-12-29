import assert from 'node:assert/strict';
import { seenReasons } from '../../src/compare/reasons.ts';
import { invoiceSettings, setInvoiceSettings, usualSettings } from '../../src/documents/invoice-settings.ts';
import { unheldAmong } from '../../src/documents/unheld.ts';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { status } from '@grpc/grpc-js';
import { channelCredentials, loadService, unary } from '../../../../libs/platform/src/index.ts';
import { certificate } from '../../../../libs/platform/src/test-certificates.ts';
import { parseKeySet } from '../../../../libs/platform-target/src/key-set.ts';
import { startListener } from '../../../../libs/platform-target/src/listener.ts';
import { claims, NOW_SECONDS, testKey } from '../../../../libs/platform-target/src/test-tokens.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { codingChoices } from '../../src/bank/choices.ts';
import { payableFromBank, saveCoding } from '../../src/bank/coding.ts';
import { keepContact } from '../../src/invoices/contacts.ts';
import { approveInvoice, planInvoice } from '../../src/documents/approve-invoice.ts';
import { voidDocument, withClosedReversalDay } from '../../src/documents/void.ts';
import { changeInvoiceDraft, createInvoiceDraft, discardInvoiceDraft, listInvoiceDrafts, readInvoiceFields } from '../../src/documents/invoice-drafts.ts';
import { addCredit } from '../../src/documents/credits.ts';
import { undoCredit } from '../../src/documents/credit-undo.ts';
import { planRefund, refundThroughGateway, undoRefund } from '../../src/documents/paid-other.ts';
import { listItems, removeItem } from '../../src/documents/open-items.ts';
import { chooseGateway, gatewayOverview } from '../../src/invoices/gateways.ts';
import { bookLeftOut } from '../../src/invoices/left-out.ts';
import { dismissHeld, countHeld, leaveOutHeld, listHeld, releaseHeld } from '../../src/invoices/held.ts';
import { heldCommands } from '../../src/held-commands.ts';
import type { Host } from '../../src/command.ts';
import { postingStore } from '../../src/outbox/store.ts';
import { servedMethods } from '../../../../libs/platform-target/src/method-table.ts';
import type { DeliveryRequest } from '../../src/invoices/delivery.ts';
import { invoiceMethods, invoiceService } from '../../src/invoices/service.ts';
import { documentDetail, documentList } from '../../src/documents/pages.ts';
import { openOn, paidAfter } from '../../src/reports/owed.ts';
import { causeLinks } from '../../src/compare/answer.ts';
import { journalSaid } from '../../src/reports/journal-file.ts';
import type { JournalLine } from '../../src/reports/journal-walk.ts';
import { savedMatching, saveMatching } from '../../src/compare/matching.ts';
import { missingReasons } from '../../src/compare/reasons.ts';
import { keyOf } from '../../src/invoices/booking.ts';
import { bookInvoiceAgain, markDealt } from '../../src/menu/again.ts';
import { listRefused } from '../../src/menu/refused.ts';
import { taxReturnPreview } from '../../src/tax/returns.ts';
import { owedSummary } from '../../src/reports/owed-summary.ts';
import { lastTaxed, setTax } from '../../src/tax/settings.ts';
import { unpaidTax, type UnpaidTax } from '../../src/tax/account-check.ts';
import { fxPosition } from '../../src/reports/fx-position.ts';
import { fxCheck } from '../../src/reports/fx-check.ts';
import type { Refused } from '../../src/refusal.ts';

const summed = (documents: UnpaidTax[]) => documents.reduce((sum, { tax }) => sum + tax, 0n);

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const tenant = randomUUID();
const now = new Date('2026-07-20T00:00:00Z');
const nzd = (amount: string) => ({ amount, currency: 'NZD' });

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
  const clearing = randomUUID();
  for (const [id, code, type, role] of [
    [randomUUID(), '610', 'asset', 'receivable'],
    [randomUUID(), '200', 'income', 'sales'],
    [randomUUID(), '820', 'liability', 'tax'],
    [randomUUID(), '830', 'liability', 'tax_pending'],
    [clearing, '620', 'asset', 'gateway_clearing'],
  ]) {
    await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
      VALUES ('${tenant}', '${id}', '${code}', 'x', '${type}', '${role}')`);
  }
  await inTenant(`INSERT INTO gateways (tenant_id, gateway, currency, account_id, set_by, set_at)
    VALUES ('${tenant}', 'card', 'NZD', '${clearing}', 'test', now())`);
  await inTenant(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ('${tenant}', '1900-01-01', 3)`);
  const given = { from: '2025-04-01', basis: 'payments', filingMonths: '2', cycleEndMonth: '3' };
  assert.equal(await setTax(server, tenant, given, { by: 'test', now }), true);
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

const line = { description: 'Consulting', net: nzd('100000'), tax: nzd('15000'), treatment: 'TAX_TREATMENT_UNSPECIFIED', zero_rating_ground: '' };
const payment = (id: string, amount: string) =>
  ({ id, gateway: 'card', date: '2026-07-09', amount: nzd(amount), applied_amount: null, fee: null as ReturnType<typeof nzd> | null });

function delivery(
  invoiceId: string,
  number: string,
  payments: ReturnType<typeof payment>[],
  change: Partial<NonNullable<DeliveryRequest['invoice']>> = {},
  sentAt = '2026-07-09T00:00:00Z',
): DeliveryRequest {
  return {
    contact: {
      source_id: 'c1',
      changed_at: '2026-07-01T00:00:00Z',
      name: 'Example Ltd',
      email: '',
      country: 'NZ',
      address_lines: [],
      tax_number: '',
    },
    invoice: {
      id: invoiceId,
      number,
      billing_date: '2026-07-01',
      total: nzd('115000'),
      tax_total: nzd('15000'),
      closed: false,
      lines: [line],
      ...change,
    },
    payments,
    credit_notes: [],
    applied_credits: [],
    refunds: [],
    sent_at: sentAt,
  };
}

async function send(
  invoiceId: string,
  number: string,
  payments: ReturnType<typeof payment>[],
  change: Partial<NonNullable<DeliveryRequest['invoice']>> = {},
  sentAt = '2026-07-09T00:00:00Z',
) {
  const request = delivery(invoiceId, number, payments, change, sentAt);
  const service = invoiceService(server, () => {}, 4, () => now);
  const receive = servedMethods([service], invoiceMethods)[1]!.handler;
  const answer: any = await receive(request, { tenant, sub: 'billing' } as never, () => {});
  const outcome = answer.outcome.replace('INVOICE_OUTCOME_', '');
  return answer.held_reason ? { outcome, reason: answer.held_reason } : { outcome };
}

test('an invoice and its payments are recorded once, and a number or a payment is taken once', async () => {
  assert.equal((await send('i1', 'INV-1', [payment('p1', '50000')])).outcome, 'ACCEPTED');
  assert.equal((await send('i1', 'INV-1', [payment('p1', '50000'), payment('p2', '65000')])).outcome, 'ACCEPTED');
  assert.deepEqual(await send('i2', 'INV-1', []), { outcome: 'HELD', reason: 'NUMBER_IN_USE' });
  assert.deepEqual(await send('i3', 'INV-3', [payment('p1', '1')]), {
    outcome: 'HELD',
    reason: 'PAYMENT_ID_IN_USE',
  });

  const [listed, ...others] = await listItems(server, tenant);
  assert.deepEqual([listed!.number, listed!.gross, listed!.paid, others.length], ['INV-1', '115000', '115000', 0]);
  const owing = (date: string) =>
    server.withTenant(tenant, async (client) => (await client.query(openOn, [tenant, date])).rows.map(({ number, total, paid }) => [number, total, paid]));
  assert.deepEqual(await owing('2026-06-30'), []);
  assert.deepEqual(await owing('2026-07-08'), [['INV-1', '115000', '0']]);
  assert.deepEqual(await owing('2026-07-09'), []);
  const paidLater = (date: string) => server.withTenant(tenant, async (client) => (await client.query(paidAfter, [tenant, date, [listed!.id]])).rows.map(({ day }) => day));
  assert.deepEqual([await paidLater('2026-07-08'), await paidLater('2026-07-09')], [['2026-07-09'], []]);
  const posted = await inTenant(`SELECT p.kind, a.code, l.side, l.amount::int FROM postings p
    JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id
    JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
    ORDER BY p.kind, l.amount, a.code`);
  assert.deepEqual(posted.map(({ kind, code, side, amount }) => `${kind} ${side} ${code} ${amount}`), [
    'invoice credit 830 15000',
    'invoice credit 200 100000',
    'invoice debit 610 115000',
    'payment credit 820 6522',
    'payment debit 830 6522',
    'payment credit 820 8478',
    'payment debit 830 8478',
    'payment credit 610 50000',
    'payment debit 620 50000',
    'payment credit 610 65000',
    'payment debit 620 65000',
  ]);
  const unbalanced = await inTenant(`SELECT posting_id FROM posting_lines GROUP BY posting_id
    HAVING sum(CASE side WHEN 'debit' THEN amount ELSE -amount END) <> 0`);
  assert.deepEqual(unbalanced, []);
  const empty = () => send('i4', 'INV-4', [], { total: nzd('0'), tax_total: nzd('0'), lines: [] });
  assert.equal((await empty()).outcome, 'ACCEPTED');
  assert.equal((await send('i4', 'INV-4', [], { total: nzd('0'), tax_total: nzd('0'), lines: [], closed: true })).outcome, 'ACCEPTED');

  const dues = await inTenant('SELECT sum(tax)::int AS tax, sum(gross)::int AS gross FROM tax_dues');
  assert.deepEqual(dues, [{ tax: 15000, gross: 115000 }]);
  assert.deepEqual(await inTenant('SELECT count(*)::int AS count FROM documents'), [{ count: 2 }]);

  const removed = await removeItem(server, tenant, listed!.id, { by: { operator: 'test' }, now });
  assert.equal((removed as Refused).refused[0]!.code, 'item_sent');
  const later = { from: '2026-06-01', basis: 'payments', filingMonths: '2', cycleEndMonth: '3', balanceMonth: '3' };
  const moved = await setTax(server, tenant, later, { by: 'test', now });
  assert.ok(typeof moved !== 'boolean');
  assert.equal(moved.refused[0].code, 'tax_booked');

  assert.equal((await send('i6', 'INV-6', [])).outcome, 'ACCEPTED');
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
    VALUES ('${tenant}', '${randomUUID()}', 'opening', 'acc:opening/1', '2026-07-01')`);
  const early = { outcome: 'HELD', reason: 'BEFORE_OPENING_UNMATCHED' };
  assert.deepEqual(await send('i5', 'INV-5', []), early);
  assert.deepEqual(await send('i6', 'INV-6', [{ ...payment('p6', '100'), date: '2026-07-01' }]), early);
  const agreement = async () => {
    const open = await server.withTenant(tenant, async (client) => (await client.query(openOn, [tenant, '2026-07-09'])).rows);
    const [receivable] = await inTenant(`SELECT coalesce(sum(CASE l.side WHEN 'debit' THEN l.amount ELSE -l.amount END), 0)::text AS balance
      FROM postings p JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id
      JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
      WHERE a.role = 'receivable' AND p.state IN ('pending', 'booked') AND p.posting_date <= '2026-07-09'`);
    const invoices = open.filter(({ kind }) => kind === 'invoice');
    assert.equal(String(invoices.reduce((sum, { total, paid }) => sum + BigInt(total) - BigInt(paid), 0n)), receivable!.balance);
    return invoices.find(({ number }) => number === 'INV-1');
  };
  const split = async () =>
    (await listItems(server, tenant)).filter(({ number }) => number === 'INV-1').map(({ paid, unbooked }) => [paid, unbooked]);
  const [invoice] = await inTenant(`SELECT id FROM documents WHERE number = 'INV-1'`);
  const waiting = (await documentDetail(server, tenant, 'invoice', String(invoice!.id), () => true))!;
  assert.deepEqual([waiting.paid.amount, waiting.payments.map(({ booked }) => booked)], ['115000', ['pending', 'pending']]);
  assert.deepEqual(waiting.history.map(({ what }) => what), ['received', 'paid', 'paid']);
  for (const [payment, state, sums] of [['p2', 'refused', ['50000', '65000']], ['p1', 'conflicted', ['0', '115000']]] as const) {
    const [held] = await inTenant(`SELECT posting_id FROM invoice_payments WHERE payment_id = '${payment}'`);
    await postingStore(server, tenant).settle(held!.posting_id, state === 'refused' ? { state, refusal: 'PERIOD_LOCKED' } : { state, entryId: '7' });
    const { paid, notBooked } = await agreement();
    assert.deepEqual([paid, notBooked], sums);
    assert.deepEqual(await split(), [sums]);
  }
  assert.deepEqual(await paidLater('2026-07-08'), []);
  const { documents } = await documentList(server, tenant, 'invoice');
  const row = documents.find(({ number }) => number === 'INV-1')!;
  assert.deepEqual([row.sent, row.total.amount, row.paid.amount, row.owing.amount, row.notBooked.amount], [true, '115000', '0', '115000', '115000']);
  const detail = (await documentDetail(server, tenant, 'invoice', row.id, () => true))!;
  const { payments } = detail;
  assert.equal(detail.contact!.country, 'NZ');
  assert.equal(detail.raisedHere, undefined);
  assert.equal(detail.carriedIn, undefined);
  assert.equal((await documentDetail(server, tenant, 'invoice', row.id, (permission) => permission !== 'contacts.read'))!.contact, null);
  assert.deepEqual(Object.fromEntries(Object.keys(row).map((key) => [key, detail[key as keyof typeof row]])), row);
  assert.deepEqual([detail.net.amount, detail.tax.amount, detail.booking.state, detail.actions], ['100000', '15000', 'pending', ['credit', 'add_file']]);
  assert.deepEqual(payments.map(({ bankLine }) => bankLine), [null, null]);
  const refusals = payments.map(({ amount, refusal }) => [amount.amount, refusal]).sort();
  assert.deepEqual(refusals, [['50000', null], ['65000', 'PERIOD_LOCKED']]);
  assert.deepEqual(detail.linesKept, { descriptions: true, quantities: false });
  assert.deepEqual(
    detail.lines.map(({ account, net, tax, gross, taxCode }) => [account.code, net.amount, tax.amount, gross.amount, taxCode]),
    [['200', '100000', '15000', '115000', 'standard_sale']],
  );
  const [waits] = await inTenant(`SELECT id FROM postings WHERE kind = 'invoice' AND state = 'pending'`);
  await postingStore(server, tenant).settle(waits!.id, { state: 'conflicted', entryId: '9' });
  const unbooked = (await documentDetail(server, tenant, 'invoice', row.id, () => true))!;
  assert.deepEqual(unbooked.booking, { state: 'refused', refusal: null });
  assert.deepEqual(unbooked.history.map(({ what }) => what), ['received']);
  assert.deepEqual(payments.map(({ from, booked }) => [from, booked]), [['sender', 'not_booked'], ['sender', 'not_booked']]);
  assert.equal(await documentDetail(server, tenant, 'bill', row.id, () => true), undefined);

  const before = (id: string, amount: string) => ({ ...payment(id, amount), date: '2026-07-01' });
  assert.equal((await send('i7', 'INV-7', [before('p7', '115000')])).outcome, 'ACCEPTED');
  assert.deepEqual(await send('i15', 'INV-7', [before('p15', '115000')]), { outcome: 'HELD', reason: 'NUMBER_IN_USE' });
  const openItem = async (number: string, party: string, dueDate: string | null = null) => {
    const item = randomUUID();
    await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency, due_date)
      VALUES ('${tenant}', '${item}', 'invoice', '${number}', '${party}', '2026-07-01', 'NZD',
        ${dueDate ? `'${dueDate}'` : null})`);
    await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
      SELECT '${tenant}', '${item}', 1, id, 56522, 8478, 65000 FROM accounts WHERE role = 'sales'`);
    await inTenant(`INSERT INTO tax_rows (tenant_id, id, document_id, registration_id, position, direction, code,
        currency, net, tax, gross, home_net, home_tax, home_gross)
      SELECT '${tenant}', '${randomUUID()}', '${item}', registration_id, 1, 'sale', 'standard_sale', 'NZD',
        56522, 8478, 65000, 56522, 8478, 65000 FROM tax_rows LIMIT 1`);
    return item;
  };
  const item = await openItem('INV-8', 'Example Ltd', '2026-07-31');
  await openItem('INV-1', 'Third Ltd');
  await openItem('INV-9', 'Example Ltd');
  await openItem('INV-9', 'Other Ltd');
  const taken = { outcome: 'HELD', reason: 'NUMBER_IN_USE' };
  assert.deepEqual(await send('i17', 'INV-9', [], { billing_date: '2026-07-02' }), taken);
  assert.equal((await inTenant(`SELECT FROM documents WHERE number = 'INV-9'`)).length, 2);
  assert.deepEqual(await send('i11', 'INV-9', [before('p11', '50000')]), early);
  assert.deepEqual(await send('i12', 'INV-1', [before('p12', '50000')]), { outcome: 'HELD', reason: 'NUMBER_IN_USE' });
  const paidByBank = await openItem('INV-11', 'Example Ltd');
  const [bankAccount, upload, bankLine, match] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await inTenant(`INSERT INTO bank_accounts (tenant_id, id, account_id, label, currency, first_date, mapping)
    SELECT '${tenant}', '${bankAccount}', id, 'x', 'NZD', '2026-07-01', '{}' FROM accounts WHERE role = 'sales';
    INSERT INTO bank_uploads (tenant_id, id, bank_account_id, source, file_sha256)
    VALUES ('${tenant}', '${upload}', '${bankAccount}', 'file', sha256('x'));
    INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    VALUES ('${tenant}', '${bankLine}', '${bankAccount}', '${upload}');
    INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency, description)
    VALUES ('${tenant}', '${bankLine}', '${bankAccount}', 1, '2026-08-01', 100, 'NZD', 'x');
    INSERT INTO bank_matches (tenant_id, id, line_id, line_version, posting_id)
    SELECT '${tenant}', '${match}', '${bankLine}', 1, posting_id FROM invoice_payments WHERE payment_id = 'p1';
    INSERT INTO allocations (tenant_id, match_id, position, document_id, amount)
    VALUES ('${tenant}', '${match}', 1, '${paidByBank}', 100)`);
  assert.deepEqual(await send('i13', 'INV-11', [before('p13', '50000')]), early);
  await assert.rejects(inTenant(`UPDATE documents SET source_id = 'other' WHERE id = '${paidByBank}'`), /paid document/);
  const released = await openItem('INV-12', 'Example Ltd', '2026-07-31');
  const [secondLine, secondMatch, refusedPosting] = [randomUUID(), randomUUID(), randomUUID()];
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
    VALUES ('${tenant}', '${refusedPosting}', 'bank', 'acc:bank/refused', '2026-08-01');
    INSERT INTO tax_dues (tenant_id, id, tax_row_id, posting_id, due_date, net, tax, gross, home_net, home_tax, home_gross)
    SELECT '${tenant}', '${randomUUID()}', id, '${refusedPosting}', '2026-08-01', net, tax, gross, net, tax, gross
      FROM tax_rows WHERE document_id = '${released}'`);
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    VALUES ('${tenant}', '${secondLine}', '${bankAccount}', '${upload}');
    INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency, description)
    VALUES ('${tenant}', '${secondLine}', '${bankAccount}', 1, '2026-08-01', 100, 'NZD', 'x');
    INSERT INTO bank_matches (tenant_id, id, line_id, line_version, posting_id)
    VALUES ('${tenant}', '${secondMatch}', '${secondLine}', 1, '${refusedPosting}');
    INSERT INTO allocations (tenant_id, match_id, position, document_id, amount)
    VALUES ('${tenant}', '${secondMatch}', 1, '${released}', 100)`);
  const ledger = postingStore(server, tenant);
  await ledger.settle(refusedPosting, { state: 'refused', refusal: 'PERIOD_LOCKED' });
  const [thirdLine, coded] = [randomUUID(), randomUUID()];
  const [refusedUndo, bookedUndo] = [randomUUID(), randomUUID()];
  const taxOf = async (posting: string, kind: string, sign: number, reverses: string | null) => {
    await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, reverses_posting_id)
      VALUES ('${tenant}', '${posting}', '${kind}', 'acc:test/${posting}', '2026-08-01', ${reverses ? `'${reverses}'` : null});
      INSERT INTO tax_dues (tenant_id, id, tax_row_id, posting_id, due_date, net, tax, gross, home_net, home_tax, home_gross)
      SELECT '${tenant}', '${randomUUID()}', id, '${posting}', '2026-08-01', ${sign} * net, ${sign} * tax, ${sign} * gross,
        ${sign} * net, ${sign} * tax, ${sign} * gross FROM tax_rows WHERE document_id = '${released}'`);
  };
  await taxOf(coded, 'bank', 1, null);
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    VALUES ('${tenant}', '${thirdLine}', '${bankAccount}', '${upload}');
    INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency, description)
    VALUES ('${tenant}', '${thirdLine}', '${bankAccount}', 1, '2026-08-01', 100, 'NZD', 'x');
    INSERT INTO bank_matches (tenant_id, id, line_id, line_version, posting_id)
    VALUES ('${tenant}', '${randomUUID()}', '${thirdLine}', 1, '${coded}')`);
  await ledger.settle(coded, { state: 'booked', entryId: '21' });
  await taxOf(refusedUndo, 'reversal', -1, coded);
  await ledger.settle(refusedUndo, { state: 'refused', refusal: 'PERIOD_LOCKED' });
  await taxOf(bookedUndo, 'reversal', -1, coded);
  await ledger.settle(bookedUndo, { state: 'booked', entryId: '22' });
  const codedAgain = randomUUID();
  await taxOf(codedAgain, 'bank', 1, null);
  await ledger.settle(codedAgain, { state: 'refused', refusal: 'PERIOD_LOCKED' });
  assert.equal((await send('i14', 'INV-12', [before('p14', '50000')])).outcome, 'ACCEPTED');
  const later14 = [before('p14', '50000'), payment('p17', '15000')];
  assert.equal((await send('i14', 'INV-12', later14)).outcome, 'ACCEPTED');
  const [sent] = await inTenant(`SELECT posting_id FROM invoice_payments WHERE payment_id = 'p17'`);
  await ledger.settle(sent!.posting_id, { state: 'refused', refusal: 'PERIOD_LOCKED' });
  const after = [...later14, payment('p18', '20000')];
  assert.equal((await send('i14', 'INV-12', after)).outcome, 'ACCEPTED');
  assert.deepEqual(await send('i8', 'INV-8', [before('p8', '40000')]), early);
  assert.equal((await send('i9', 'INV-8', [before('p9', '50000')])).outcome, 'ACCEPTED');
  const dated = { due_date: '2026-08-15' };
  assert.equal((await send('i9', 'INV-8', [before('p9', '50000'), payment('p10', '65000')], dated)).outcome, 'ACCEPTED');
  assert.deepEqual(
    await inTenant(`SELECT d.number, d.source_id AS source, p.payment_id AS payment, p.amount::int AS amount
      FROM documents d JOIN invoice_payments p ON p.tenant_id = d.tenant_id AND p.document_id = d.id WHERE d.id = '${item}'`),
    [{ number: 'INV-8', source: 'i9', payment: 'p10', amount: 65000 }],
  );
  assert.deepEqual(
    await inTenant(`SELECT d.number, c.source_id AS sender FROM documents d
      JOIN contacts c ON c.tenant_id = d.tenant_id AND c.id = d.contact_id WHERE d.number IN ('INV-1', 'INV-8') ORDER BY d.number`),
    [{ number: 'INV-1', sender: 'c1' }, { number: 'INV-8', sender: 'c1' }],
  );
  assert.deepEqual(await inTenant(`SELECT sum(tax)::int AS tax FROM tax_dues`), [{ tax: 36521 }]);
  assert.deepEqual(await inTenant(`SELECT FROM documents WHERE number = 'INV-7'`), []);
  await assert.rejects(inTenant(`UPDATE documents SET source_id = 'other' WHERE id = '${item}'`), /only marked as removed/);
  const other = await openItem('INV-10', 'Example Ltd');
  await assert.rejects(inTenant(`UPDATE documents SET source_id = 'other', removed_at = now() WHERE id = '${other}'`), /only a live invoice/);
  await inTenant(`UPDATE documents SET removed_at = now() WHERE id = '${other}'`);
  assert.deepEqual(await send('i16', 'INV-10', [before('p16', '50000')]), early);
  await assert.rejects(inTenant(`UPDATE documents SET source_id = 'other' WHERE id = '${other}'`), /only a live invoice/);
  assert.equal((await send('i18', 'INV-10', [], { billing_date: '2026-07-02' })).outcome, 'ACCEPTED');

  const extra = randomUUID();
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
    VALUES ('${tenant}', '${extra}', 'payment', 'acc:payment/extra', '2026-07-09');
    INSERT INTO invoice_payments (tenant_id, gateway, payment_id, document_id, posting_id, paid_on, amount)
    VALUES ('${tenant}', 'card', 'extra', '${item}', '${extra}', '2026-07-09', 15000)`);
  await ledger.settle(extra, { state: 'refused', refusal: 'PERIOD_LOCKED' });
  const open = await server.withTenant(tenant, async (client) => (await client.query(openOn, [tenant, '2026-07-09'])).rows);
  const covered = open.find(({ id }) => id === item);
  assert.equal(covered, undefined);
  const kept = (await listItems(server, tenant)).find(({ number }) => number === 'INV-8')!;
  assert.deepEqual([kept.paid, kept.unbooked], ['65000', '15000']);
  const [sold] = await inTenant(`SELECT id FROM postings WHERE kind = 'invoice' AND external_id = '${keyOf('inv', 'i1')}'`);
  await ledger.settle(sold!.id, { state: 'refused', refusal: 'PERIOD_LOCKED' });
  const said = await server.withTenant(tenant, async (client) => (await listRefused(client, tenant)).bookings.map(({ what }) => what));
  assert.ok(said.includes('Invoice INV-1, Example Ltd'), said.join('; '));
  assert.ok(said.includes('Payment for invoice INV-8, Example Ltd'), said.join('; '));
  assert.ok(said.includes('Reversal of bank line: x'), said.join('; '));
  const dueDates = (rows: { number: string; dueDate: string | null }[]) =>
    ['INV-8', 'INV-12'].map((number) => rows.find((row) => row.number === number)?.dueDate);
  assert.deepEqual(dueDates(open), [undefined, '2026-07-31']);
  assert.deepEqual(dueDates(await listItems(server, tenant)), ['2026-08-15', '2026-07-31']);

  const rows = await server.withTenant(tenant, async (client) => (await client.query(openOn, [tenant, '2026-08-01'])).rows);
  const owedOf = (some: typeof rows) => String(some.reduce((sum, { total, paid }) => sum + BigInt(total) - BigInt(paid), 0n));
  const invoices = rows.filter(({ kind }) => kind === 'invoice');
  const lateOn = (at: string) => invoices.filter(({ dueDate }) => dueDate !== null && dueDate < at);
  const late = lateOn('2026-08-01');
  const summary = await owedSummary(server, tenant, (permission) => permission === 'sales.read', new Date('2026-08-01T00:00:00Z'));
  assert.ok('date' in summary && late.length > 0);
  assert.deepEqual([summary.date, summary.payable], ['2026-08-01', undefined]);
  assert.deepEqual(
    summary.receivable!.totals.map(({ owing, count, overdue, overdueCount }) => [owing.amount, count, overdue.amount, overdueCount]),
    [[owedOf(invoices), invoices.length, owedOf(late), late.length]],
  );
  const onTheDay = await owedSummary(server, tenant, () => true, new Date('2026-07-31T00:00:00Z'));
  assert.ok('date' in onTheDay);
  assert.equal(onTheDay.receivable!.totals[0]!.overdueCount, lateOn('2026-07-31').length);
  assert.ok('refused' in (await owedSummary(server, randomUUID(), () => true, now)));

  const [neighbour, account] = [randomUUID(), randomUUID()];
  await server.withTenant(neighbour, async (client) => {
    await client.query(`INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`, [neighbour]);
    await client.query(`INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, $2, '200', 'x', 'income')`, [neighbour, account]);
    const theirDocuments = [['N-1', '2026-07-01', '2026-07-20', 11500], ['N-2', '2026-07-01', null, 100], ['N-3', '2026-07-01', '2026-07-20', -500]] as const;
    for (const [number, date, due, gross] of theirDocuments) {
      const document = randomUUID();
      await client.query(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency, due_date)
        VALUES ($1, $2, 'invoice', $3, 'Example Ltd', $4, 'NZD', $5)`, [neighbour, document, number, date, due]);
      await client.query(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
        VALUES ($1, $2, 1, $3, $4, 0, $4)`, [neighbour, document, account, gross]);
    }
  });
  const theirs = await owedSummary(server, neighbour, () => true, new Date('2026-08-01T00:00:00Z'));
  assert.ok('date' in theirs);
  assert.deepEqual(
    theirs.receivable!.totals.map(({ owing, count, overdue, overdueCount }) => [owing.amount, count, overdue.amount, overdueCount]),
    [['11100', 3, '11500', 1]],
  );
  assert.deepEqual(await owedSummary(server, tenant, (permission) => permission === 'sales.read', new Date('2026-08-01T00:00:00Z')), summary);
  assert.equal((await send('i6', 'INV-6', [payment('p7', '100')])).outcome, 'ACCEPTED');
  const [seventh] = await inTenant(`SELECT document_id, posting_id FROM invoice_payments WHERE payment_id = 'p7'`);
  const paidOnSeventh = () => server.withTenant(tenant, async (client) => (await client.query(paidAfter, [tenant, '2026-07-08', [seventh!.document_id]])).rows.map(({ day }) => day));
  assert.deepEqual(await paidOnSeventh(), ['2026-07-09']);
  const undone = randomUUID();
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, reverses_posting_id)
    VALUES ('${tenant}', '${undone}', 'reversal', 'acc:test/${undone}', '2026-07-20', '${seventh!.posting_id}')`);
  await postingStore(server, tenant).settle(undone, { state: 'booked', entryId: '8' });
  assert.deepEqual(await paidOnSeventh(), []);
});

test('a held invoice is released once its cause is fixed, or dismissed', async () => {
  const by = { by: 'test', now };
  const after = { billing_date: '2026-07-02' };
  const viaWire = [{ ...payment('h-p1', '115000'), gateway: 'wire', date: '2026-07-10' }];
  for (const hour of ['01', '02', '00']) {
    const dated = { ...after, due_date: '2026-08-05' };
    const sent = await send('held-1', 'INV-90', viaWire, dated, `2026-07-09T${hour}:00:00Z`);
    assert.equal(sent.reason, 'UNKNOWN_GATEWAY');
  }
  const mine = async () => (await listHeld(server, tenant)).invoices.filter(({ invoiceId }) => invoiceId.startsWith('held-'));
  const listed = async (id: string) => (await mine()).find(({ invoiceId }) => invoiceId === id)!.content;
  const held1 = await listed('held-1');
  assert.deepEqual(await mine(), [
    { invoiceId: 'held-1', content: held1, number: 'INV-90', customer: 'Example Ltd', date: '2026-07-02', total: '115000', currency: 'NZD', reason: 'UNKNOWN_GATEWAY', alike: [], dismissable: true, booked: false, leftBefore: [], leavesOut: 0, leavable: false, gateways: [{ gateway: 'wire', currency: 'NZD' }] },
  ]);
  const release = () => releaseHeld(server, tenant, 'held-1', held1, 'mapped', by, 4);
  assert.deepEqual(await release(), { outcome: 'HELD', reason: 'UNKNOWN_GATEWAY', repeat: false });
  await inTenant(`INSERT INTO gateways (tenant_id, gateway, currency, account_id, set_by, set_at)
    SELECT tenant_id, 'wire', currency, account_id, set_by, set_at FROM gateways WHERE gateway = 'card' LIMIT 1`);
  const keptDueDate = () => inTenant(`SELECT due_date::text AS due FROM sent_invoices WHERE source_id = 'held-1'`);
  assert.deepEqual(await keptDueDate(), [{ due: null }]);
  assert.equal(((await release()) as { outcome: string }).outcome, 'ACCEPTED');
  assert.deepEqual(await keptDueDate(), [{ due: '2026-08-05' }]);
  assert.deepEqual(await inTenant(`SELECT payment_id AS id FROM invoice_payments WHERE payment_id = 'h-p1'`), [{ id: 'h-p1' }]);
  assert.deepEqual(await mine(), []);
  assert.ok('refused' in ((await release()) as object));

  const wrong = { ...after, total: nzd('120000'), tax_total: nzd('20000'), lines: [{ ...line, tax: nzd('20000') }] };
  assert.equal((await send('held-2', 'INV-91', [], wrong)).reason, 'TAX_RATE');
  const held2 = await listed('held-2');
  assert.equal(await dismissHeld(server, tenant, 'held-2', held2, 'a test invoice', by), true);
  assert.equal((await send('held-2', 'INV-91', [], wrong)).reason, 'TAX_RATE');
  assert.deepEqual(await mine(), []);
  assert.ok('refused' in ((await releaseHeld(server, tenant, 'held-2', held2, 'again', by, 4)) as object));
  assert.equal((await send('held-2', 'INV-91', [], { ...wrong, billing_date: '2026-07-03' })).reason, 'DISMISSED_BEFORE');
  const stale = await dismissHeld(server, tenant, 'held-2', held2, 'sent twice', by);
  assert.equal((stale as { refused: { code: string }[] }).refused[0]!.code, 'held_changed');
  assert.equal((await send('held-9', 'INV-99', [], wrong)).reason, 'TAX_RATE');
  const seen = await server.withTenant(tenant, (client) => seenReasons(client, tenant, '2026-07-31', 'NZD', '2026-04-01'));
  assert.deepEqual(seen.filter(({ what }) => what === 'held').map(({ code, amount }) => [code, amount]), [['610', -120000n], ['200', 100000n], ['830', 20000n], ['610', -120000n], ['200', 100000n], ['830', 20000n]]);
  const page = (after?: string) => listHeld(server, tenant, { after, limit: 1 });
  const counted = await server.withTenant(tenant, (client) => countHeld(client, tenant));
  assert.equal(counted, (await listHeld(server, tenant)).invoices.length);
  const first = await page('held-');
  assert.deepEqual([first.invoices[0]!.invoiceId, first.next], ['held-2', 'held-2']);
  const second = await page(first.next!);
  assert.equal(second.invoices[0]!.invoiceId, 'held-9');
  assert.ok('refused' in ((await dismissHeld(server, tenant, 'held-2', held2, '', by)) as object));
  assert.deepEqual(await inTenant('SELECT source_id AS id, resolution, note, by FROM held_resolutions ORDER BY seq'), [
    { id: 'held-1', resolution: 'released', note: 'mapped', by: 'test' },
    { id: 'held-2', resolution: 'dismissed', note: 'a test invoice', by: 'test' },
  ]);
  for (const change of [`UPDATE held_resolutions SET note = 'x'`, 'DELETE FROM held_resolutions', 'TRUNCATE held_resolutions']) {
    await assert.rejects(inTenant(change), /is not allowed|permission denied/);
  }

  assert.equal((await send('held-3', 'INV-92', [], after)).outcome, 'ACCEPTED');
  assert.equal((await send('held-3', 'INV-92', [], { ...after, number: 'INV-93' })).reason, 'CHANGED');
  assert.deepEqual(await releaseHeld(server, tenant, 'held-3', await listed('held-3'), 'no', by, 4), { outcome: 'HELD', reason: 'CHANGED', repeat: false });
  assert.deepEqual(await inTenant(`SELECT FROM held_resolutions WHERE source_id = 'held-3'`), []);

  const other = randomUUID();
  await server.withTenant(other, (client) =>
    client.query(`INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`, [other]),
  );
  assert.deepEqual(await listHeld(server, other), { invoices: [], next: null, openedOn: null, leftOut: { count: 0, invoices: [] } });
  const held3 = await listed('held-3');
  for (const resolve of [
    () => releaseHeld(server, other, 'held-3', held3, 'theirs', by, 4),
    () => dismissHeld(server, other, 'held-3', held3, 'theirs', by),
  ]) {
    const theirs = await resolve();
    assert.equal((theirs as { refused: { code: string }[] }).refused[0]!.code, 'not_held');
  }
});

test('after a dismissal another copy of the invoice is booked only by the owner', async () => {
  const by = { by: 'test', now };
  const billed = { billing_date: '2026-07-02' };
  const paid = [{ ...payment('left-p', '115000'), date: '2026-07-10' }];
  const content = async () => (await listHeld(server, tenant)).invoices.find(({ invoiceId }) => invoiceId === 'left')!.content;
  const sales = () => inTenant(`SELECT FROM documents WHERE source_id = 'left'`);
  const again = { outcome: 'HELD', reason: 'DISMISSED_BEFORE' };
  const withFee = await send('left', 'INV-95', [{ ...paid[0]!, fee: nzd('3000') }], billed);
  assert.deepEqual(withFee, { outcome: 'HELD', reason: 'FEE_NOT_SUPPORTED' });
  assert.equal(await dismissHeld(server, tenant, 'left', await content(), 'coded from the bank', by), true);
  assert.deepEqual(await send('left', 'INV-95', paid, billed), again);
  assert.deepEqual(await send('left', 'INV-95', paid, { billing_date: '2026-07-03' }), again);
  const noted = { ...billed, lines: [{ ...line, description: 'Consulting in July' }] };
  assert.deepEqual(await send('left', 'INV-95', paid, noted), again);
  assert.equal((await sales()).length, 0);
  const released = await releaseHeld(server, tenant, 'left', await content(), 'not in the books yet', by, 4);
  assert.equal('refused' in released ? released : released.outcome, 'ACCEPTED');
  assert.equal((await sales()).length, 1);
  assert.deepEqual(await send('left', 'INV-95', paid, billed), { outcome: 'HELD', reason: 'CHANGED' });
});

test('a payment dismissed on a booked invoice is left out of later copies until it comes again changed', async () => {
  const by = { by: 'test', now };
  const user = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${tenant}', '${user}', 'Robin')`);
  const billed = { billing_date: '2026-07-02' };
  const later = (id: string, amount: string) => ({ ...payment(id, amount), date: '2026-07-10' });
  const left = { ...later('aside-1', '50000'), fee: nzd('100') };
  const second = later('aside-2', '10000');
  const held = async () => (await listHeld(server, tenant)).invoices.find(({ invoiceId }) => invoiceId === 'aside');
  const shown = async () => {
    const [{ id }] = await inTenant(`SELECT id FROM documents WHERE source_id = 'aside'`);
    const found = await documentDetail(server, tenant, 'invoice', id, () => true);
    return found!.paymentsLeftOut?.map(({ amount, note, by }) => [amount.amount, note, by]);
  };
  const booked = () => inTenant(`SELECT payment_id AS id FROM invoice_payments WHERE payment_id LIKE 'aside-%' ORDER BY 1`);
  assert.equal((await send('aside', 'INV-196', [], billed)).outcome, 'ACCEPTED');
  assert.equal((await send('aside', 'INV-196', [left], billed)).reason, 'FEE_NOT_SUPPORTED');
  assert.equal(await dismissHeld(server, tenant, 'aside', (await held())!.content, 'paid twice', { by: user, now }), true);
  assert.deepEqual(await send('aside', 'INV-196', [left], billed), { outcome: 'UNCHANGED' });
  assert.deepEqual(await send('aside', 'INV-196', [left, second], billed), { outcome: 'ACCEPTED' });
  assert.deepEqual(await booked(), [{ id: 'aside-2' }]);
  assert.deepEqual(await shown(), [['50000', 'paid twice', 'Robin']]);

  const changed = { ...left, amount: nzd('40000'), fee: null };
  const third = later('aside-3', '1000');
  assert.equal((await send('aside', 'INV-196', [changed, second, third], billed)).reason, 'DISMISSED_BEFORE');
  const again = (await held())!;
  assert.deepEqual([again.reason, again.booked, again.leftBefore, again.leavesOut], ['PAYMENT_LEFT_OUT_BEFORE', true, ['aside-1'], 2]);
  const released = await releaseHeld(server, tenant, 'aside', again.content, 'it is real', by, 4);
  assert.equal('refused' in released ? released : released.outcome, 'ACCEPTED');
  assert.deepEqual(await booked(), [{ id: 'aside-1' }, { id: 'aside-2' }, { id: 'aside-3' }]);
  assert.equal(await shown(), undefined);

  const renamed = { ...billed, lines: [{ ...line, description: 'Advice' }] };
  const fourth = later('aside-4', '1000');
  assert.equal((await send('aside', 'INV-196', [changed, second, third, fourth], renamed)).reason, 'CHANGED');
  assert.equal(await dismissHeld(server, tenant, 'aside', (await held())!.content, 'keep the first', by), true);
  assert.equal((await send('aside', 'INV-196', [changed, second, third, fourth], renamed)).reason, 'CHANGED');
  assert.equal(await held(), undefined);
  assert.deepEqual(await shown(), [['1000', 'keep the first', 'test']]);
  await assert.rejects(inTenant(`UPDATE set_aside_payments SET note = 'x'`), /is not allowed|permission denied/);
});

test('a payment left out is booked after all, on the day named, and its copies are then unchanged', async () => {
  const by = { by: 'test', now };
  const billed = { billing_date: '2026-07-02' };
  const paid = [{ ...payment('reb-1', '50000'), gateway: 'later', date: '2026-07-10' }, { ...payment('reb-2', '120000'), date: '2026-07-10' }];
  const id = async () => (await inTenant(`SELECT id FROM documents WHERE source_id = 'rebooked'`))[0].id;
  const book = async (key: string, late = {}) => {
    const result = await bookLeftOut(server, tenant, await id(), JSON.stringify(key === 'reb-1' ? ['later', key] : ['card', key]), by, 4, late);
    return result === true || !result ? result : [result.refused[0]!.code, result.refused[0]!.value];
  };
  const before = { ...payment('reb-0', '100'), date: '2026-07-10' };
  const copy = [before, paid[0]!];
  assert.equal((await send('rebooked', 'INV-297', [before], billed)).outcome, 'ACCEPTED');
  assert.deepEqual(await send('rebooked', 'INV-297', copy, billed), { outcome: 'HELD', reason: 'UNKNOWN_GATEWAY' });
  const [held] = (await listHeld(server, tenant)).invoices.filter(({ invoiceId }) => invoiceId === 'rebooked');
  assert.equal(await dismissHeld(server, tenant, 'rebooked', held!.content, 'no account for it', by), true);
  const both = [...copy, { ...payment('reb-3', '100'), gateway: 'never', date: '2026-07-10' }];
  assert.equal((await send('rebooked', 'INV-297', both, billed)).reason, 'UNKNOWN_GATEWAY');
  assert.deepEqual(await book('reb-1'), ['unknown_gateway', undefined]);
  await inTenant(`INSERT INTO gateways (tenant_id, gateway, currency, account_id, set_by, set_at)
    SELECT tenant_id, 'later', currency, account_id, set_by, set_at FROM gateways WHERE gateway = 'card' AND currency = 'NZD' LIMIT 1`);
  assert.deepEqual(await book('reb-1', { lockedThrough: '2026-07-15' }), ['book_on', '2026-07-16']);
  assert.equal(await book('reb-1', { lockedThrough: '2026-07-15', bookOn: '2026-07-16' }), true);
  assert.deepEqual(await inTenant(`SELECT paid_on::text AS day, amount::text FROM invoice_payments WHERE payment_id = 'reb-1'`), [{ day: '2026-07-10', amount: '50000' }]);
  assert.deepEqual(await inTenant(`SELECT p.posting_date::text AS day FROM postings p JOIN invoice_payments i ON i.tenant_id = p.tenant_id AND i.posting_id = p.id WHERE i.payment_id = 'reb-1'`), [{ day: '2026-07-16' }]);
  const [rest] = (await listHeld(server, tenant)).invoices.filter(({ invoiceId }) => invoiceId === 'rebooked');
  assert.equal(await dismissHeld(server, tenant, 'rebooked', rest!.content, 'no account for it', by), true);
  assert.deepEqual((await listHeld(server, tenant)).invoices.filter(({ invoiceId }) => invoiceId === 'rebooked'), []);
  assert.deepEqual(await send('rebooked', 'INV-297', copy, billed), { outcome: 'UNCHANGED' });
  const removed = { outcome: 'HELD', reason: 'PAYMENT_REMOVED' };
  assert.deepEqual(await send('rebooked', 'INV-297', [before], billed), removed);
  const [without] = (await listHeld(server, tenant)).invoices.filter(({ invoiceId }) => invoiceId === 'rebooked');
  assert.equal(await dismissHeld(server, tenant, 'rebooked', without!.content, 'it did happen', by), true);
  assert.deepEqual(await send('rebooked', 'INV-297', [before], billed), removed);
  assert.deepEqual((await listHeld(server, tenant)).invoices.filter(({ invoiceId }) => invoiceId === 'rebooked'), []);
  assert.deepEqual(await send('rebooked', 'INV-297', copy, billed), { outcome: 'UNCHANGED' });
  assert.deepEqual(await book('reb-1'), ['not_left_out', undefined]);
  const made = await bookLeftOut(server, tenant, await id(), 'constructor', by, 4);
  assert.equal(made !== true && made?.refused[0]!.code, 'not_left_out');

  assert.equal((await send('rebooked', 'INV-297', [before, ...paid], billed)).reason, 'OVERPAID');
  const [over] = (await listHeld(server, tenant)).invoices.filter(({ invoiceId }) => invoiceId === 'rebooked');
  assert.equal(await dismissHeld(server, tenant, 'rebooked', over!.content, 'too much', by), true);
  assert.deepEqual(await book('reb-2'), ['overpaid', undefined]);

  const terms = (amount: string) => [before, paid[0]!, { ...payment('reb-4', amount), date: '2026-07-10' }];
  for (const amount of ['300', '200']) {
    assert.equal((await send('rebooked', 'INV-297', [...terms(amount), { ...payment('reb-5', '100'), gateway: 'never' }], billed)).outcome, 'HELD');
    const [next] = (await listHeld(server, tenant)).invoices.filter(({ invoiceId }) => invoiceId === 'rebooked');
    assert.equal(await dismissHeld(server, tenant, 'rebooked', next!.content, 'not yet', by), true);
  }
  await send('rebooked', 'INV-297', terms('300'), billed);
  const lacking = [before, paid[0]!, { ...payment('reb-6', '100'), gateway: 'never', date: '2026-07-10' }];
  assert.equal((await send('rebooked', 'INV-297', lacking, billed)).reason, 'UNKNOWN_GATEWAY');
  assert.equal(await bookLeftOut(server, tenant, await id(), JSON.stringify(['card', 'reb-4']), by, 4), true);
  assert.deepEqual(await inTenant(`SELECT amount::text FROM invoice_payments WHERE payment_id = 'reb-4'`), [{ amount: '200' }]);
  const [older] = (await listHeld(server, tenant)).invoices.filter(({ invoiceId }) => invoiceId === 'rebooked');
  assert.equal(await dismissHeld(server, tenant, 'rebooked', older!.content, 'not this one', by), true);
  const [gone] = (await listHeld(server, tenant)).invoices.filter(({ invoiceId }) => invoiceId === 'rebooked');
  assert.equal(gone!.reason, 'PAYMENT_REMOVED');
  assert.deepEqual(await send('rebooked', 'INV-297', lacking, billed), removed);
});

test('the due date of the newest delivery taken is what is owed by, and one without takes it back', async () => {
  const due = async () => [
    (await listItems(server, tenant)).find(({ number }) => number === 'INV-20')?.dueDate,
    (await server.withTenant(tenant, async (client) => (await client.query(openOn, [tenant, '2026-07-09'])).rows)).find(
      ({ number }) => number === 'INV-20',
    )?.dueDate,
  ];
  const sent = (change: { due_date?: string }, at: string) => send('i20', 'INV-20', [], { billing_date: '2026-07-02', ...change }, at);
  assert.equal((await sent({ due_date: '2026-08-20' }, '2026-07-09T01:00:00Z')).outcome, 'ACCEPTED');
  assert.deepEqual(await due(), ['2026-08-20', '2026-08-20']);
  assert.equal((await sent({ due_date: '2026-09-20' }, '2026-07-09T02:00:00Z')).outcome, 'UNCHANGED');
  assert.deepEqual(await due(), ['2026-09-20', '2026-09-20']);
  assert.equal((await sent({}, '2026-07-09T03:00:00Z')).outcome, 'UNCHANGED');
  assert.deepEqual(await due(), [null, null]);
});

test('a delivery that lacks an account role keeps nothing, and the log names the role and the invoice', async () => {
  const bare = randomUUID();
  await server.withTenant(bare, (client) =>
    client.query(`INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`, [bare]),
  );
  await server.withTenant(bare, (client) =>
    client.query(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ($1, '1900-01-01', 3)`, [bare]),
  );
  const given = { from: '2025-04-01', basis: 'payments', filingMonths: '2', cycleEndMonth: '3' };
  assert.equal(await setTax(server, bare, given, { by: 'test', now }), true);
  const logged: unknown[] = [];
  const service = invoiceService(server, (event, fields) => logged.push([event, fields]), 4, () => now);
  const request = {
    contact: { source_id: 'c1', changed_at: '2026-07-01T00:00:00Z', name: 'Example Ltd', email: '', country: 'NZ', address_lines: [], tax_number: '' },
    invoice: { id: 'b1', number: 'B-1', billing_date: '2026-07-01', total: nzd('115000'), tax_total: nzd('15000'), closed: false, lines: [line] },
    payments: [], credit_notes: [], applied_credits: [], refunds: [], sent_at: '2026-07-09T00:00:00Z',
  };
  const reason = 'no account has the role receivable, sales, tax';
  const receive = servedMethods([service], invoiceMethods)[1]!.handler;
  await assert.rejects(receive(request, { tenant: bare, sub: 'billing' } as never, () => {}), { message: reason });
  assert.deepEqual(logged, [['invoice not taken', { tenant: bare, sub: 'billing', invoice: 'b1', reason }]]);
  const kept = await server.withTenant(bare, async (client) =>
    (await client.query('SELECT FROM sent_invoices UNION ALL SELECT FROM documents UNION ALL SELECT FROM contacts')).rows,
  );
  assert.deepEqual(kept, []);
});

test('each recorded line keeps its own description', async () => {
  const lines = [
    { ...line, description: 'Design', net: nzd('60000'), tax: nzd('9000') },
    { ...line, description: 'Travel', net: nzd('40000'), tax: nzd('6000') },
  ];
  assert.deepEqual(await send('described', 'INV-DESCRIBED', [], { lines, billing_date: '2026-07-15' }), { outcome: 'ACCEPTED' });
  const kept = await inTenant(`SELECT l.description FROM document_lines l
    JOIN documents d ON d.tenant_id = l.tenant_id AND d.id = l.document_id
    WHERE d.number = 'INV-DESCRIBED' ORDER BY l.position`);
  assert.deepEqual(kept, [{ description: 'Design' }, { description: 'Travel' }]);
  const [booking] = await inTenant(`SELECT id FROM postings WHERE external_id = '${keyOf('inv', 'described')}'`);
  await postingStore(server, tenant).settle(booking!.id, { state: 'booked', entryId: 'described' });
  const whole = await server.withTenant(tenant, async (client) => {
    const open = (await client.query(openOn, [tenant, '2026-07-15'])).rows.filter(({ number }) => number === 'INV-DESCRIBED');
    return missingReasons(client, tenant, '2026-07-15', 'NZD', '2026-04-01', open);
  });
  assert.deepEqual(whole.map(({ code, amount }) => [code, amount]).sort(), [['200', -100000n], ['610', 115000n], ['830', -15000n]]);
  const document = whole[0]!.key!;
  const cause = (what: 'missing' | 'later', key: string) => ({ what, found: [{ key, of: '' }], parts: [] });
  const links = await server.withTenant(tenant, (client) => causeLinks(client, tenant, [cause('missing', document), cause('later', booking!.id)]));
  const invoice = { to: 'invoice', id: document };
  assert.deepEqual([...links], [[booking!.id, invoice], [document, invoice]]);
  const stranger = randomUUID();
  const none = await server.withTenant(stranger, (client) => causeLinks(client, stranger, [cause('missing', document), cause('later', booking!.id)]));
  assert.equal(none.size, 0);
});

test('the matching of a comparison is kept for one set of books, replaced, and names only its accounts', async () => {
  const user = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${tenant}', '${user}', 'Olive')`);
  const matching = { code: 'Code', amount: 'Value', accounts: { Old: '200' } };
  const save = (accounts: Record<string, string>) => saveMatching(server, tenant, user, { ...matching, accounts }, '2026-07-15');
  assert.equal(await savedMatching(server, tenant), null);
  assert.deepEqual(await save({ Old: '200' }), matching);
  await save({ Old: '610' });
  const unknown = await save({ Old: '000' });
  assert.ok('refused' in unknown);
  assert.equal(unknown.refused[0]!.code, 'unknown_code');
  assert.deepEqual((await savedMatching(server, tenant))!.accounts, { Old: '610' });
  assert.equal(await savedMatching(server, randomUUID()), null);
});

test('a zero-rated invoice in US dollars waits for its rate, and its NZ value is in the sales and zero-rated boxes', async () => {
  for (const [code, type, role] of [['630', 'asset', 'fx_clearing'], ['498', 'expense', 'fx_result']]) {
    await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
      VALUES ('${tenant}', '${randomUUID()}', '${code}', 'x', '${type}', '${role}')`);
  }
  await inTenant(`INSERT INTO gateways (tenant_id, gateway, currency, account_id, set_by, set_at)
    SELECT tenant_id, gateway, 'USD', account_id, set_by, set_at FROM gateways WHERE gateway = 'card' AND currency = 'NZD' LIMIT 1`);
  const usd = (amount: string) => ({ amount, currency: 'USD' });
  const abroad = {
    billing_date: '2026-07-02',
    total: usd('11500'),
    tax_total: usd('0'),
    lines: [{ ...line, net: usd('11500'), tax: usd('0'), treatment: 'TAX_TREATMENT_ZERO_RATED', zero_rating_ground: 'EXPORTED_SERVICES' }],
  };
  const boxes = async () => {
    const preview = await taxReturnPreview(server, tenant, { periodEnd: '2026-07-31' }, now);
    assert.ok('boxes' in preview, JSON.stringify(preview));
    return ['5', '6', '8'].map((box) => BigInt(preview.boxes[box]!.amount));
  };
  const before = await boxes();
  assert.equal((await send('usd-1', 'INV-U1', [], abroad, '2026-07-09T01:00:00Z')).reason, 'NO_RATE');
  const rateOf = (date: string, quoted: string, number = 1) => inTenant(`INSERT INTO rates (tenant_id, operator, currency, rate_date, number, quoted, quote, source)
    VALUES ('${tenant}', 'test', 'USD', '${date}', ${number}, ${quoted}, 'foreign_per_home', 'the bank')`);
  const release = async (outcome = 'ACCEPTED') => {
    const held = (await listHeld(server, tenant)).invoices.find(({ invoiceId }) => invoiceId === 'usd-1')!;
    const released = await releaseHeld(server, tenant, 'usd-1', held.content, 'rate imported', { by: 'test', now }, 4);
    assert.equal((released as { outcome: string }).outcome, outcome);
  };
  await rateOf('2026-06-24', '0.5');
  await release('HELD');
  await rateOf('2026-07-02', '0.5');
  await release();
  const paid = [{ ...payment('usd-p1', '5000'), amount: usd('5000') }];
  assert.equal((await send('usd-1', 'INV-U1', paid, abroad, '2026-07-09T02:00:00Z')).reason, 'NO_RATE');
  await rateOf('2026-07-09', '0.46');
  await release();
  const position = async (date: string) => {
    const found = await fxPosition(server, tenant, date, 30);
    assert.ok(!('refused' in found), JSON.stringify(found));
    return found.rows.map(({ kind, balance, carried, difference }) => [kind, balance.amount, carried.amount, difference.amount]);
  };
  assert.deepEqual(await position('2026-07-09'), [['account', '5000', '10870', '0'], ['receivable', '6500', '13000', '1130']]);
  assert.deepEqual(await position('2026-07-08'), [['receivable', '11500', '23000', '0']]);
  assert.deepEqual(await position('2026-07-01'), []);
  const rest = [...paid, { ...payment('usd-p2', '6500'), amount: usd('6500') }];
  assert.equal((await send('usd-1', 'INV-U1', rest, abroad, '2026-07-09T03:00:00Z')).outcome, 'ACCEPTED');

  assert.deepEqual(
    await inTenant(`SELECT d.rate_date::text AS date, d.rate_source AS source, l.home_gross::text AS home
      FROM documents d JOIN document_lines l ON l.tenant_id = d.tenant_id AND l.document_id = d.id WHERE d.number = 'INV-U1'`),
    [{ date: '2026-07-02', source: 'the bank', home: '23000' }],
  );
  assert.deepEqual(
    await inTenant(`SELECT currency, foreign_amount::text AS foreign, home_amount::text AS home, rate_date::text AS date
      FROM money_movements ORDER BY foreign_amount`),
    [
      { currency: 'USD', foreign: '5000', home: '10870', date: '2026-07-09' },
      { currency: 'USD', foreign: '6500', home: '14130', date: '2026-07-09' },
    ],
  );
  assert.deepEqual(
    await inTenant(`SELECT l.side, l.amount::text AS amount, l.currency FROM posting_lines l
      JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id WHERE a.role = 'fx_result' ORDER BY l.amount`),
    [
      { side: 'credit', amount: '870', currency: 'NZD' },
      { side: 'credit', amount: '1130', currency: 'NZD' },
    ],
  );
  assert.deepEqual(
    await inTenant(`SELECT u.gross::text AS gross, u.home_gross::text AS home FROM tax_dues u
      JOIN tax_rows t ON t.tenant_id = u.tenant_id AND t.id = u.tax_row_id
      JOIN documents d ON d.tenant_id = t.tenant_id AND d.id = t.document_id WHERE d.number = 'INV-U1' ORDER BY u.gross`),
    [
      { gross: '5000', home: '10000' },
      { gross: '6500', home: '13000' },
    ],
  );
  const mine = await inTenant(`SELECT id FROM postings WHERE external_id IN ('${keyOf('inv', 'usd-1')}', '${keyOf('pay', '["card","usd-p1"]')}',
    '${keyOf('pay', '["card","usd-p2"]')}')`);
  assert.equal(mine.length, 3);
  for (const [index, { id }] of mine.entries()) {
    await postingStore(server, tenant).settle(id, { state: 'booked', entryId: `usd-${index}` });
  }
  const after = await boxes();
  assert.deepEqual(after.map((amount, index) => amount - before[index]!), [23000n, 23000n, 0n]);
  const ledger = {
    getBalance: async (_: string, __: string, account: string) => ({
      totals: await inTenant(`SELECT l.currency, coalesce(sum(l.amount) FILTER (WHERE l.side = 'debit'), 0)::text AS debits,
          coalesce(sum(l.amount) FILTER (WHERE l.side = 'credit'), 0)::text AS credits
        FROM posting_lines l JOIN postings p ON p.tenant_id = l.tenant_id AND p.id = l.posting_id
        JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
        WHERE a.ledger_account_id = '${account}' AND p.state NOT IN ('refused', 'conflicted') GROUP BY l.currency`),
      final: false,
      locked_through: '',
    }),
  };
  await inTenant(`UPDATE accounts SET ledger_account_id = '${randomUUID()}' WHERE role = 'fx_clearing' AND ledger_account_id IS NULL`);
  await rateOf('2026-07-09', '0.47', 2);
  const checked = await fxCheck(server, ledger, tenant, '2026-07-09');
  assert.ok(!('refused' in checked), JSON.stringify(checked));
  assert.deepEqual(checked.mismatches, []);
  const nothing = { getBalance: async () => ({ totals: [], final: false, locked_through: '' }) };
  const short = await fxCheck(server, nothing, tenant, '2026-07-09');
  assert.ok(!('refused' in short));
  assert.deepEqual(short.mismatches.map(({ currency, ledger, records }) => [currency, ledger, records]), [['NZD', 0n, 25000n], ['USD', 0n, -11500n]]);
  assert.deepEqual(
    checked.repriced.map(({ used, now }) => `${used}, now ${now}`),
    ['0.46 foreign_per_home, now 0.47 foreign_per_home', '0.46 foreign_per_home, now 0.47 foreign_per_home'],
  );

  const bare = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency, rate_quoted, rate_quote, rate_date, rate_source)
    SELECT '${tenant}', '${bare}', 'bill', '', 'Market Stall', '2026-07-09', currency, 0.46, rate_quote, '2026-07-09', rate_source
    FROM documents WHERE currency = 'USD' AND rate_date IS NOT NULL LIMIT 1`);
  const unnumbered = await fxCheck(server, ledger, tenant, '2026-07-09');
  assert.ok(!('refused' in unnumbered));
  assert.ok(unnumbered.repriced.some(({ booking }) => booking === 'bill with no number, Market Stall of 2026-07-09'));

  const moved = async (state: string, foreign: bigint, home: bigint) => {
    const posting = randomUUID();
    await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
      VALUES ('${tenant}', '${posting}', 'journal', 'acc:journal/${posting}', '2026-07-20')`);
    await inTenant(`INSERT INTO money_movements (tenant_id, posting_id, account_id, currency, moved_on, foreign_amount, home_amount)
      SELECT '${tenant}', '${posting}', id, 'USD', '2026-07-20', ${foreign}, ${home} FROM accounts WHERE code = '620'`);
    await inTenant(`UPDATE postings SET state = '${state}' WHERE id = '${posting}'`);
  };
  await moved('pending', -22500n, -45000n);
  await moved('pending', 1000n, 2000n);
  await moved('refused', 90000n, 180000n);
  const late = [{ ...payment('usd-p3', '11500'), amount: usd('11500') }];
  assert.equal((await send('usd-2', 'INV-U2', late, abroad, '2026-07-09T04:00:00Z')).outcome, 'ACCEPTED');
  const repaid = `FROM postings p JOIN %s x ON x.tenant_id = p.tenant_id AND x.posting_id = %s
    WHERE p.external_id = '${keyOf('pay', '["card","usd-p3"]')}'`;
  assert.deepEqual(
    await inTenant(`SELECT x.home_amount::text AS home ${repaid.replace('%s', 'money_movements').replace('%s', 'p.id')}`),
    [{ home: '21191' }],
  );
  assert.deepEqual(
    await inTenant(`SELECT x.side, x.amount::text AS amount ${repaid.replace('%s', 'posting_lines').replace('%s', 'p.id')}
      AND x.account_id = (SELECT id FROM accounts WHERE role = 'fx_result') ORDER BY x.side`),
    [
      { side: 'credit', amount: '1468' },
      { side: 'debit', amount: '3277' },
    ],
  );
});

const foreign = (billing_date: string, total: string, tax: string) => ({
  billing_date,
  total: { amount: total, currency: 'USD' },
  tax_total: { amount: tax, currency: 'USD' },
  lines: [{ ...line, net: { amount: String(Number(total) - Number(tax)), currency: 'USD' }, tax: { amount: tax, currency: 'USD' } }],
});
const wired = (id: string, date: string, amount: string) =>
  ({ ...payment(id, amount), gateway: 'wire', date, amount: { amount, currency: 'USD' } });

async function creditAbroad(number: string, date: string, gross: string, late: { lockedThrough?: string; bookOn?: string } = {}) {
  const [{ id }] = await inTenant(`SELECT id FROM documents WHERE number = '${number}'`);
  const note = { id: randomUUID(), number: `CN-${number}-${gross}`, date, reason: 'Returned', lines: [{ line: 1, gross }] };
  assert.equal(await addCredit(server, tenant, 'invoice', id, note, { by: { operator: 'test' }, now, ...late }), 'saved');
  const [{ posting }] = await inTenant(`SELECT posting_id AS posting FROM credit_notes WHERE id = '${note.id}'`);
  await postingStore(server, tenant).settle(posting, { state: 'booked', entryId: note.id });
  const [{ key }] = await inTenant(`SELECT external_id AS key FROM postings WHERE id = '${posting}'`);
  const [said] = await server.withTenant(tenant, (client) => journalSaid(client, tenant, [{ entry_external_id: key } as JournalLine]));
  assert.equal(said!.documents, `invoice ${number}`);
  return { id, credit: note.id, posting };
}

const written = (posting: string) =>
  inTenant(`SELECT a.role, l.side, l.amount::int, l.currency FROM posting_lines l
    JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
    WHERE l.posting_id = '${posting}' ORDER BY l.position`).then((lines) =>
    lines.map(({ role, side, amount, currency }) => `${side} ${role} ${currency} ${amount}`));

test('a foreign credit takes the value and rate of the invoice, and the later payment makes the gain on what is left', async () => {
  const account = randomUUID();
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ('${tenant}', '${account}', '640', 'x', 'asset')`);
  await inTenant(`INSERT INTO gateways (tenant_id, gateway, currency, account_id, set_by, set_at)
    VALUES ('${tenant}', 'wire', 'USD', '${account}', 'test', now())`);
  await inTenant(`INSERT INTO rates (tenant_id, operator, currency, rate_date, number, quoted, quote, source)
    VALUES ('${tenant}', 'test', 'USD', '2026-07-14', 1, 0.6, 'foreign_per_home', 'the bank'),
      ('${tenant}', 'test', 'USD', '2026-07-16', 1, 0.57, 'foreign_per_home', 'the bank')`);
  const pending = () => server.withTenant(tenant, async (client) => summed(await unpaidTax(client, tenant, '2026-07-20')));
  const boxes = async () => {
    const preview = await taxReturnPreview(server, tenant, { periodEnd: '2026-07-31' }, now);
    assert.ok('boxes' in preview, JSON.stringify(preview));
    return preview.boxes;
  };
  const sale = foreign('2026-07-14', '23000', '3000');
  const before = await pending();
  assert.equal((await send('fc', 'INV-FC', [], sale)).outcome, 'ACCEPTED');
  const due = await boxes();
  assert.equal(await pending() - before, 5000n);

  const { id, posting, credit } = await creditAbroad('INV-FC', '2026-07-15', '6900', { lockedThrough: '2026-07-15', bookOn: '2026-07-16' });
  assert.deepEqual(await written(posting), [
    'debit sales NZD 10000',
    'debit tax_pending NZD 1500',
    'debit fx_clearing USD 6900',
    'credit fx_clearing NZD 11500',
    'credit receivable USD 6900',
  ]);
  assert.deepEqual(
    await inTenant(`SELECT posting_date::text AS booked, true_date::text AS happened FROM postings WHERE id = '${posting}'`),
    [{ booked: '2026-07-16', happened: '2026-07-15' }],
  );
  assert.deepEqual(
    await inTenant(`SELECT home_net::int AS net, home_tax::int AS tax, home_gross::int AS gross FROM credit_lines WHERE credit_id = '${credit}'`),
    [{ net: 10000, tax: 1500, gross: 11500 }],
  );
  assert.equal(await pending() - before, 3500n);
  const listed = await server.withTenant(tenant, (client) => unpaidTax(client, tenant, '2026-07-20'));
  assert.deepEqual(listed.filter(({ number }) => number === 'INV-FC').map(({ kind, tax }) => [kind, tax]), [['invoice', 3500n]]);
  assert.deepEqual(await boxes(), due);
  const owing = async () => {
    const found = await fxPosition(server, tenant, '2026-07-16', 30);
    assert.ok(!('refused' in found), JSON.stringify(found));
    return found.rows.filter(({ kind }) => kind === 'receivable').map(({ balance, carried }) => [balance.amount, carried.amount]);
  };
  assert.deepEqual(await owing(), [['16100', '26833']]);

  assert.equal((await send('fc', 'INV-FC', [wired('fc-p', '2026-07-16', '16100')], sale, '2026-07-16T00:00:00Z')).outcome, 'ACCEPTED');
  const [paid] = await inTenant(`SELECT posting_id AS posting, home_released::int AS released FROM invoice_payments WHERE document_id = '${id}'`);
  assert.equal(paid.released, 26833);
  assert.deepEqual((await written(paid.posting)).filter((entry) => entry.includes('fx_result')), ['credit fx_result NZD 1413']);
  assert.deepEqual(
    await inTenant(`SELECT home_tax::int AS tax, home_gross::int AS gross FROM tax_dues WHERE posting_id = '${paid.posting}'`),
    [{ tax: 3500, gross: 26833 }],
  );
  await postingStore(server, tenant).settle(paid.posting, { state: 'booked', entryId: 'fc-paid' });
  assert.equal(await pending(), before);
  assert.deepEqual(await owing(), []);
});

test('foreign credits and a payment in any order leave nothing carried and no tax pending', async () => {
  for (const paidAfter of [0, 2, 3]) {
    const number = `INV-FR${paidAfter}`;
    const sale = foreign('2026-07-14', '10000', '1304');
    assert.equal((await send(number, number, [], sale)).outcome, 'ACCEPTED');
    const steps = ['1111', '2222', '3333'];
    steps.splice(paidAfter, 0, 'pay');
    for (const step of steps) {
      if (step !== 'pay') await creditAbroad(number, '2026-07-15', step);
      else {
        const paid = [wired(`${number}-p`, '2026-07-16', '3334')];
        assert.equal((await send(number, number, paid, sale, '2026-07-16T00:00:00Z')).outcome, 'ACCEPTED');
      }
    }
    const [{ id }] = await inTenant(`SELECT id FROM documents WHERE number = '${number}'`);
    assert.deepEqual(
      await inTenant(`SELECT a.role, l.currency, sum(CASE WHEN l.side = 'debit' THEN l.amount ELSE -l.amount END)::int AS left
        FROM posting_lines l JOIN postings p ON p.tenant_id = l.tenant_id AND p.id = l.posting_id
        JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
        WHERE a.role IN ('receivable', 'tax_pending', 'fx_clearing') AND (p.external_id = '${keyOf('inv', number)}'
          OR p.id IN (SELECT posting_id FROM credit_notes WHERE document_id = '${id}'
            UNION SELECT posting_id FROM invoice_payments WHERE document_id = '${id}'))
        GROUP BY a.role, l.currency ORDER BY a.role, l.currency`),
      [
        { role: 'fx_clearing', currency: 'NZD', left: 5849 },
        { role: 'fx_clearing', currency: 'USD', left: -3334 },
        { role: 'receivable', currency: 'USD', left: 0 },
        { role: 'tax_pending', currency: 'NZD', left: 0 },
      ],
    );
    assert.deepEqual(
      await inTenant(`SELECT (l.home_net - coalesce((SELECT sum(c.home_net) FROM credit_lines c WHERE c.document_id = l.document_id), 0)
          - (SELECT sum(u.home_net) FROM tax_dues u JOIN tax_rows t ON t.id = u.tax_row_id WHERE t.document_id = l.document_id))::int AS net,
        (l.home_gross - coalesce((SELECT sum(c.home_gross) FROM credit_lines c WHERE c.document_id = l.document_id), 0)
          - (SELECT sum(i.home_released) FROM invoice_payments i WHERE i.document_id = l.document_id))::int AS carried
        FROM document_lines l WHERE l.document_id = '${id}'`),
      [{ net: 0, carried: 0 }],
    );
  }
});

test('a foreign refund through a gateway gives up what the gateway carried, in parts, and is taken back', async () => {
  const account = randomUUID();
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
    VALUES ('${tenant}', '${account}', '641', 'x', 'asset', 'gateway_clearing')`);
  await inTenant(`INSERT INTO gateways (tenant_id, gateway, currency, account_id, set_by, set_at)
    VALUES ('${tenant}', 'shop', 'USD', '${account}', 'test', now())`);
  const unfilled = randomUUID();
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
    VALUES ('${tenant}', '${unfilled}', '642', 'x', 'asset', 'gateway_clearing')`);
  await inTenant(`INSERT INTO gateways (tenant_id, gateway, currency, account_id, set_by, set_at)
    VALUES ('${tenant}', 'till', 'USD', '${unfilled}', 'test', now())`);
  const sale = foreign('2026-07-14', '23000', '3000');
  const paid = [{ ...wired('fx-back-p', '2026-07-16', '23000'), gateway: 'shop' }];
  assert.equal((await send('fx-back', 'INV-FXB', paid, sale, '2026-07-16T00:00:00Z')).outcome, 'ACCEPTED');
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE state = 'pending'`);
  const { id } = await creditAbroad('INV-FXB', '2026-07-17', '6900');
  const given = { by: { operator: 'test' }, now, maxAgeDays: 7 };
  const back = (amount: string, code = '641') => ({ id: randomUUID(), date: '2026-07-18', account: code, amount });

  const empty = await planRefund(server, tenant, id, back('3900', '642'), given);
  assert.ok(empty && !('refused' in empty), JSON.stringify(empty));
  assert.match(empty.warnings!.join(' '), /goes below zero/);
  assert.deepEqual(empty.entry.filter(({ code }) => code === '498').map(({ side, amount }) => [side, amount.amount]), [['debit', '342']]);

  const first = back('3000');
  assert.deepEqual(await refundThroughGateway(server, null, tenant, id, first, given), { id: first.id });
  assert.deepEqual(await refundThroughGateway(server, null, tenant, id, first, given), { id: first.id });
  const rest = back('3900');
  assert.deepEqual(await refundThroughGateway(server, null, tenant, id, rest, given), { id: rest.id });
  const refunds = () => inTenant(`SELECT a.home_released::int AS released, m.foreign_amount::int AS foreign, m.home_amount::int AS home,
      (SELECT sum(d.home_tax)::int FROM tax_dues d WHERE d.posting_id = k.posting_id) AS tax
    FROM allocations a JOIN bank_matches k ON k.id = a.match_id JOIN money_movements m ON m.posting_id = k.posting_id
    WHERE a.document_id = '${id}' AND k.id IN ('${first.id}', '${rest.id}') ORDER BY a.amount DESC`);
  assert.deepEqual(await refunds(), [
    { released: -5000, foreign: -3000, home: -5263, tax: -652 },
    { released: -6500, foreign: -3900, home: -6842, tax: -848 },
  ]);

  await inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE state = 'pending'`);
  assert.deepEqual(await undoRefund(server, null, tenant, { document: id, payment: rest.id }, given), { id: rest.id });
  const [left] = await inTenant(`SELECT sum(foreign_amount)::int AS foreign, sum(home_amount)::int AS home
    FROM money_movements WHERE account_id = '${account}'`);
  assert.deepEqual(left, { foreign: 20000, home: 35088 });
});

test('what a credit note takes off is not billed, paid or matched again', async () => {
  const later = { billing_date: '2026-07-15' };
  const credit = { date: '2026-07-16', reason: 'Returned', lines: [{ line: 1, gross: '23000' }] };
  const add = async (number: string) => {
    const [document] = await inTenant(`SELECT id FROM documents WHERE number = '${number}'`);
    const note = { ...credit, id: randomUUID(), number: `CN-${number}` };
    assert.equal(await addCredit(server, tenant, 'invoice', document.id, note, { by: { operator: 'test' }, now }), 'saved');
    return document.id;
  };
  assert.equal((await send('credited', 'INV-CREDITED', [], later)).outcome, 'ACCEPTED');
  const document = await add('INV-CREDITED');
  const over = { ...payment('p-over', '92001'), date: '2026-07-17' };
  assert.equal((await send('credited', 'INV-CREDITED', [over], later)).outcome, 'HELD');
  const paid = { ...payment('p-credited', '92000'), date: '2026-07-17' };
  assert.equal((await send('credited', 'INV-CREDITED', [paid], later)).outcome, 'ACCEPTED');
  const dues = await inTenant(`SELECT sum(d.tax)::int AS tax, sum(d.gross)::int AS gross FROM tax_dues d
    JOIN tax_rows t ON t.tenant_id = d.tenant_id AND t.id = d.tax_row_id WHERE t.document_id = '${document}'`);
  assert.deepEqual(dues, [{ tax: 12000, gross: 92000 }]);

  const item = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${item}', 'invoice', 'INV-ITEM', 'Example Ltd', '2026-07-02', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${item}', 1, id, 100000, 15000, 115000 FROM accounts WHERE code = '200'`);
  await add('INV-ITEM');
  assert.deepEqual(await send('matching', 'INV-ITEM', []), { outcome: 'HELD', reason: 'BEFORE_OPENING_UNMATCHED' });
  await inTenant(`UPDATE postings p SET state = 'refused' FROM credit_notes n
    WHERE p.tenant_id = n.tenant_id AND p.id = n.posting_id AND n.document_id = '${item}'`);
  assert.equal((await send('matching-again', 'INV-ITEM', [])).outcome, 'ACCEPTED');
});

test('a later payment does not count one the ledger refused as paid or as taxed', async () => {
  const later = { billing_date: '2026-07-15' };
  const taken = (id: string, amount: string, date = '2026-07-17') => ({ ...payment(id, amount), date });
  const first = taken('p-kept', '50000');
  const lost = taken('p-lost', '40000');
  assert.equal((await send('relost', 'INV-LOST', [first, lost], later)).outcome, 'ACCEPTED');
  const [held] = await inTenant("SELECT posting_id FROM invoice_payments WHERE payment_id = 'p-lost'");
  await postingStore(server, tenant).settle(held!.posting_id, { state: 'refused', refusal: 'PERIOD_LOCKED' });
  const taxedTo = () => server.withTenant(tenant, (client) => lastTaxed(client, tenant));
  const kept = await taxedTo();
  const ahead = randomUUID();
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
    VALUES ('${tenant}', '${ahead}', 'payment', 'acc:test/${ahead}', '2026-09-30');
    INSERT INTO invoice_payments (tenant_id, gateway, payment_id, document_id, posting_id, paid_on, amount)
    SELECT tenant_id, 'card', 'p-ahead', document_id, '${ahead}', '2026-09-30', 100 FROM invoice_payments WHERE payment_id = 'p-lost';
    INSERT INTO tax_dues (tenant_id, id, tax_row_id, posting_id, due_date, net, tax, gross, home_net, home_tax, home_gross)
    SELECT tenant_id, '${randomUUID()}', tax_row_id, '${ahead}', '2026-09-30', net, tax, gross, home_net, home_tax, home_gross
      FROM tax_dues WHERE posting_id = '${held!.posting_id}'`);
  assert.equal(await taxedTo(), '2026-09-30');
  await postingStore(server, tenant).settle(ahead, { state: 'refused', refusal: 'PERIOD_LOCKED' });
  assert.equal(await taxedTo(), kept);
  const [{ id }] = await inTenant("SELECT id FROM documents WHERE number = 'INV-LOST'");
  const note = { id: randomUUID(), number: 'CN-LOST', date: '2026-07-18', reason: 'Returned', lines: [{ line: 1, gross: '40000' }] };
  assert.equal(await addCredit(server, tenant, 'invoice', id, note, { by: { operator: 'test' }, now }), 'saved');
  const again = [first, lost, taken('p-again', '25000', '2026-07-19')];
  assert.deepEqual(await send('relost', 'INV-LOST', again, later), { outcome: 'ACCEPTED' });
  const dues = await inTenant(`SELECT i.payment_id AS payment, d.tax::int AS tax FROM invoice_payments i
    JOIN tax_dues d ON d.tenant_id = i.tenant_id AND d.posting_id = i.posting_id
    WHERE i.payment_id IN ('p-kept', 'p-again') ORDER BY i.payment_id`);
  assert.deepEqual(dues, [{ payment: 'p-again', tax: 3261 }, { payment: 'p-kept', tax: 6522 }]);
});

test('a sender payment after a refund counts the money paid back', async () => {
  const later = { billing_date: '2026-07-15' };
  const first = { ...payment('p-back-1', '100000'), date: '2026-07-16' };
  assert.deepEqual(await send('back', 'INV-BACK', [first], later), { outcome: 'ACCEPTED' });
  const [{ id }] = await inTenant("SELECT id FROM documents WHERE number = 'INV-BACK'");
  const given = { by: { operator: 'test' }, now };
  const note = { id: randomUUID(), number: 'CN-BACK', date: '2026-07-16', reason: 'Returned', lines: [{ line: 1, gross: '23000' }] };
  assert.equal(await addCredit(server, tenant, 'invoice', id, note, given), 'saved');
  const back = { id: randomUUID(), date: '2026-07-18', account: '620', amount: '8000' };
  assert.deepEqual(await refundThroughGateway(server, null, tenant, id, back, given), { id: back.id });
  await inTenant(`UPDATE postings p SET state = 'refused' FROM credit_notes n
    WHERE p.tenant_id = n.tenant_id AND p.id = n.posting_id AND n.document_id = '${id}'`);
  const second = { ...payment('p-back-2', '15000'), date: '2026-07-17' };
  assert.deepEqual(await send('back', 'INV-BACK', [first, second], later), { outcome: 'ACCEPTED' });
  const dues = await inTenant(`SELECT sum(d.gross)::int AS gross FROM tax_dues d
    JOIN tax_rows t ON t.tenant_id = d.tenant_id AND t.id = d.tax_row_id WHERE t.document_id = '${id}'`);
  assert.deepEqual(dues, [{ gross: 107000 }]);
});

test('a sender payment counts a refund whose undo the books did not take', async () => {
  const free = { ...line, description: 'Freight', net: nzd('115000'), tax: nzd('0'), treatment: 'TAX_TREATMENT_ZERO_RATED', zero_rating_ground: 'EXPORTED_SERVICES' };
  const later = { billing_date: '2026-07-15', total: nzd('230000'), lines: [line, free] };
  const first = { ...payment('p-kept-1', '220000'), date: '2026-07-16' };
  assert.deepEqual(await send('kept', 'INV-KEPT', [first], later), { outcome: 'ACCEPTED' });
  const [{ id }] = await inTenant("SELECT id FROM documents WHERE number = 'INV-KEPT'");
  const given = { by: { operator: 'test' }, now };
  const note = { id: randomUUID(), number: 'CN-KEPT', date: '2026-07-16', reason: 'Returned', lines: [{ line: 1, gross: '23000' }] };
  assert.equal(await addCredit(server, tenant, 'invoice', id, note, given), 'saved');
  const back = { id: randomUUID(), date: '2026-07-18', account: '620', amount: '8000' };
  assert.deepEqual(await refundThroughGateway(server, null, tenant, id, back, given), { id: back.id });
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE kind = 'refund' AND state = 'pending'`);
  assert.deepEqual(await undoRefund(server, null, tenant, { document: id, payment: back.id }, given), { id: back.id });
  await inTenant(`UPDATE postings SET state = 'conflicted' WHERE kind = 'reversal' AND state = 'pending'`);
  await inTenant(`UPDATE postings p SET state = 'refused' FROM credit_notes n
    WHERE p.tenant_id = n.tenant_id AND p.id = n.posting_id AND n.document_id = '${id}'`);
  const second = { ...payment('p-kept-2', '10000'), date: '2026-07-19' };
  assert.deepEqual(await send('kept', 'INV-KEPT', [first, second], later), { outcome: 'ACCEPTED' });
  const dues = await inTenant(`SELECT sum(d.tax)::int AS tax, sum(d.gross)::int AS gross FROM tax_dues d
    JOIN tax_rows t ON t.tenant_id = d.tenant_id AND t.id = d.tax_row_id
    WHERE t.document_id = '${id}' AND d.due_date = '2026-07-19'`);
  assert.deepEqual(dues, [{ tax: 1165, gross: 10000 }]);
});

test('a delivery that meets a lock is answered as unavailable, and books once when sent again', async (t) => {
  const path = '/magntre.invoices.v1.InvoiceService/ReceiveInvoice';
  const authority = certificate('server authority', 'ml-dsa-87');
  const callers = certificate('caller authority', 'ml-dsa-87');
  const key = testKey();
  const held = { keys: parseKeySet(JSON.stringify({ keys: [key.jwk] })), fetchStartedAt: 0 };
  const listening = await startListener({
    port: 0,
    host: '127.0.0.1',
    identity: certificate('server', 'ml-dsa-87', authority, false, ['server']),
    callerCa: callers.cert,
    tokens: {
      issuer: 'core',
      audience: 'target',
      keys: { held: () => held, refetch: async () => {} },
      wallClock: () => NOW_SECONDS * 1000,
      monotonicClock: () => 0,
    },
    table: invoiceMethods,
    services: [invoiceService(server, () => {}, 4, () => now)],
    log: () => {},
  });
  t.after(() => listening.stop());
  const InvoiceService = loadService(
    new URL('../../../../proto/magntre/invoices/v1/invoices.proto', import.meta.url),
    'magntre.invoices.v1.InvoiceService',
  );
  const client = new InvoiceService(`localhost:${listening.port}`, channelCredentials(authority.cert));
  const holder = new pg.Client(at('accounting_migrator'));
  t.after(async () => {
    client.close();
    await holder.end();
  });
  await holder.connect();
  const receive = () =>
    unary<{ outcome: string }>(client, 'ReceiveInvoice', delivery('busy', 'BUSY-1', [], { billing_date: '2026-07-20' }), key.token(claims({ tenant, methods: [path] })));
  const kept = () => inTenant("SELECT count(*)::int AS count FROM documents WHERE number = 'BUSY-1'");

  await holder.query('BEGIN; LOCK TABLE posting_lines IN SHARE ROW EXCLUSIVE MODE');
  await assert.rejects(receive(), { code: status.UNAVAILABLE, details: 'try again in a moment' });
  await holder.query('ROLLBACK');
  assert.deepEqual(await kept(), [{ count: 0 }]);
  assert.equal((await receive()).outcome, 'INVOICE_OUTCOME_ACCEPTED');
  assert.equal((await receive()).outcome, 'INVOICE_OUTCOME_UNCHANGED');
  assert.deepEqual(await kept(), [{ count: 1 }]);
});

test('a sent invoice or payment dated in a closed period is held, and booked on the first open day', async () => {
  const owner = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${tenant}', '${owner}', 'Sam')`);
  await inTenant(`INSERT INTO book_closes (tenant_id, seq, to_date, user_id) VALUES ('${tenant}', 1, '2026-07-10', '${owner}')`);
  const heldAs = { outcome: 'HELD', reason: 'PERIOD_CLOSED' };
  assert.deepEqual(await send('late-1', 'INV-300', [payment('late-p1', '115000')], { billing_date: '2026-07-02' }), heldAs);
  assert.deepEqual(await inTenant(`SELECT FROM documents WHERE source_id = 'late-1'`), []);
  const { content } = (await listHeld(server, tenant)).invoices.find(({ invoiceId }) => invoiceId === 'late-1')!;
  const release = async (bookOn?: string, invoice = 'late-1', held = content) => {
    const done = await releaseHeld(server, tenant, invoice, held, 'paid late', { by: 'test', now }, 4, { bookOn });
    return 'refused' in done ? done : done.outcome === 'HELD' ? done.reason : done.outcome;
  };
  const voidable = { actions: ['void'], booking: { state: 'booked' }, date: '2026-07-02' };
  assert.deepEqual(await withClosedReversalDay(server, tenant, voidable), { ...voidable, voidOn: '2026-07-11' });
  assert.deepEqual(await withClosedReversalDay(server, tenant, { ...voidable, date: '2026-07-12' }), { ...voidable, date: '2026-07-12' });
  assert.equal(await release(), 'PERIOD_CLOSED');
  assert.equal(await release('2026-07-12'), 'PERIOD_CLOSED');
  const said: string[] = [];
  const say = (line: string) => said.push(line);
  assert.equal(heldCommands['held release']!.ledger!({}), true);
  const named = { tenant, invoice: 'late-1', content, note: 'paid late', 'book-on': '2026-07-10' };
  await heldCommands['held release']!.act({ database: server }, named, { say, warn: say }, {} as never, {});
  assert.deepEqual(said, ['still held: PERIOD_CLOSED; name the first open day with --book-on=2026-07-11']);
  assert.equal(await release('2026-07-11'), 'ACCEPTED');
  const booked = (invoice: string, paid: string) =>
    inTenant(`SELECT p.kind, p.posting_date::text AS booked, p.true_date::text AS dated FROM postings p
      WHERE p.external_id = '${keyOf('inv', invoice)}'
        OR p.id IN (SELECT posting_id FROM invoice_payments WHERE payment_id = '${paid}') ORDER BY p.kind`);
  assert.deepEqual(await booked('late-1', 'late-p1'), [
    { kind: 'invoice', booked: '2026-07-11', dated: '2026-07-02' },
    { kind: 'payment', booked: '2026-07-11', dated: '2026-07-09' },
  ]);
  assert.deepEqual(
    await inTenant(`SELECT DISTINCT d.due_date::text AS due FROM tax_dues d JOIN invoice_payments i
      ON i.tenant_id = d.tenant_id AND i.posting_id = d.posting_id WHERE i.payment_id = 'late-p1'`),
    [{ due: '2026-07-09' }],
  );

  const open = { billing_date: '2026-07-11' };
  assert.deepEqual(await send('late-2', 'INV-301', [], open), { outcome: 'ACCEPTED' });
  const onCloseDay = [{ ...payment('late-p2', '115000'), date: '2026-07-10' }];
  assert.deepEqual(await send('late-2', 'INV-301', onCloseDay, open, '2026-07-12T00:00:00Z'), heldAs);
  const paid = (await listHeld(server, tenant)).invoices.find(({ invoiceId }) => invoiceId === 'late-2')!.content;
  const ledgerLocked = { bookOn: '2026-07-11', lockedThrough: '2026-07-11' };
  const refused = await releaseHeld(server, tenant, 'late-2', paid, 'paid late', { by: 'test', now }, 4, ledgerLocked);
  assert.equal('refused' in refused ? refused : refused.outcome, 'HELD');
  assert.equal(await release('2026-07-11', 'late-2', paid), 'ACCEPTED');
  assert.deepEqual(await booked('late-2', 'late-p2'), [
    { kind: 'invoice', booked: '2026-07-11', dated: null },
    { kind: 'payment', booked: '2026-07-11', dated: '2026-07-10' },
  ]);
});

test('a sent invoice credited and refunded by hand is unchanged when it is delivered again', async () => {
  await inTenant(`INSERT INTO rates (tenant_id, operator, currency, rate_date, number, quoted, quote, source)
    VALUES ('${tenant}', 'test', 'USD', '2026-07-02', 1, 0.6, 'foreign_per_home', 'the bank'),
      ('${tenant}', 'test', 'USD', '2026-07-09', 1, 0.6, 'foreign_per_home', 'the bank') ON CONFLICT DO NOTHING`);
  const bankAccount = async (code: string, currency: string) => {
    const [account, id, upload] = [randomUUID(), randomUUID(), randomUUID()];
    await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ('${tenant}', '${account}', '${code}', 'x', 'asset')`);
    await inTenant(`INSERT INTO bank_accounts (tenant_id, id, account_id, label, currency, first_date, mapping)
      VALUES ('${tenant}', '${id}', '${account}', 'x${code}', '${currency}', '2026-04-01', '{}')`);
    await inTenant(`INSERT INTO bank_uploads (tenant_id, id, bank_account_id, source, file_sha256)
      VALUES ('${tenant}', '${upload}', '${id}', 'file', sha256('${code}'))`);
    return async (amount: number) => {
      const line = randomUUID();
      await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id) VALUES ('${tenant}', '${line}', '${id}', '${upload}')`);
      await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount,
          currency, description) VALUES ('${tenant}', '${line}', '${id}', 1, '2026-07-18', ${amount}, '${currency}', 'x')`);
      return line;
    };
  };
  const currencies = [
    { currency: 'NZD', gateway: 'card', clearing: '620', total: 115000, part: 23000, back: 8000, line: await bankAccount('100', 'NZD') },
    { currency: 'USD', gateway: 'shop', clearing: '641', total: 23000, part: 6900, back: 3000, line: await bankAccount('101', 'USD') },
  ];
  const given = { by: { operator: 'test' }, now, maxAgeDays: 7 };
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ('${tenant}', '${randomUUID()}', '900', 'x', 'equity')`);
  const funds = { account: '900', amount: '1000.00', tax: 'outside' };
  const funded = await saveCoding(server, tenant, await currencies[1]!.line(100000), [funds], given);
  assert.ok('id' in funded, JSON.stringify(funded));
  const books = ['documents', 'document_lines', 'postings', 'posting_lines', 'invoice_payments', 'allocations', 'bank_matches', 'money_movements', 'credit_notes', 'tax_dues'];
  const stored = () =>
    inTenant(books.map((table) => `SELECT '${table}' AS held, md5(string_agg(r::text, ',' ORDER BY r::text)) AS rows FROM ${table} r`).join(' UNION ALL '));
  const settle = () => inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE state = 'pending'`);

  for (const { currency, gateway, clearing, total, part, back, line } of currencies) {
    for (const { share, way, late } of [
      { share: 'part', way: 'gateway', late: true },
      { share: 'part', way: 'bank transfer', late: false },
      { share: 'full', way: 'gateway', late: false },
      { share: 'full', way: 'bank transfer', late: false },
    ]) {
      const key = `hand-${currency}-${share}-${way}`;
      const money = (amount: number) => ({ amount: String(amount), currency });
      const sale = currency === 'NZD' ? {} : foreign('2026-07-11', String(total), '3000');
      const change = { ...sale, billing_date: late ? '2026-07-02' : '2026-07-11' };
      const paid = [{ ...payment(`${key}-p`, String(total)), gateway, date: late ? '2026-07-09' : '2026-07-16', amount: money(total) }];
      const deliver = (sentAt = '2026-07-16T00:00:00Z') => send(key, key, paid, change, sentAt);
      if (late) {
        assert.deepEqual(await deliver(), { outcome: 'HELD', reason: 'PERIOD_CLOSED' }, key);
        const { content } = (await listHeld(server, tenant)).invoices.find(({ invoiceId }) => invoiceId === key)!;
        const released = await releaseHeld(server, tenant, key, content, 'late', { by: 'test', now }, 7, { bookOn: '2026-07-11' });
        assert.ok(!('refused' in released) && released.outcome === 'ACCEPTED', JSON.stringify(released));
      } else {
        assert.deepEqual(await deliver(), { outcome: 'ACCEPTED' }, key);
      }
      await settle();

      const [{ id }] = await inTenant(`SELECT id FROM documents WHERE source_id = '${key}'`);
      const credited = share === 'full' ? total : part;
      const refunded = share === 'full' ? total : back;
      const note = { id: randomUUID(), number: `CN-${key}`, date: '2026-07-17', reason: 'Returned', lines: [{ line: 1, gross: String(credited) }] };
      assert.equal(await addCredit(server, tenant, 'invoice', id, note, given), 'saved', key);
      await settle();
      const refund = { id: randomUUID(), date: '2026-07-18', account: clearing, amount: String(refunded) };
      assert.deepEqual(await refundThroughGateway(server, null, tenant, id, refund, given), { id: refund.id }, key);
      const sentLine = way === 'bank transfer' ? await line(-refunded) : randomUUID();
      if (way === 'bank transfer') {
        const sent = { account: clearing, amount: (-refunded / 100).toFixed(2), tax: 'outside' };
        const coded = await saveCoding(server, tenant, sentLine, [sent], given);
        assert.ok('id' in coded, `${key} ${JSON.stringify(coded)}`);
      }
      const [{ held }] = await inTenant(`SELECT sum(CASE WHEN l.side = 'debit' THEN l.amount ELSE -l.amount END)::int AS held
        FROM posting_lines l JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
        WHERE a.code = '${clearing}' AND l.currency = '${currency}' AND l.posting_id IN (
          SELECT posting_id FROM invoice_payments WHERE document_id = '${id}'
          UNION SELECT posting_id FROM bank_matches WHERE id = '${refund.id}' OR line_id = '${sentLine}')`);
      assert.equal(held, way === 'bank transfer' ? total : total - refunded, key);
      const [{ taxed }] = await inTenant(`SELECT sum(d.tax)::int AS taxed FROM tax_dues d
        JOIN tax_rows t ON t.tenant_id = d.tenant_id AND t.id = d.tax_row_id WHERE t.document_id = '${id}'`);
      assert.equal(taxed, Math.round(((total - refunded) * 3) / 23), key);
      assert.deepEqual(
        await inTenant(`SELECT FROM posting_lines GROUP BY posting_id, currency
          HAVING sum(CASE WHEN side = 'debit' THEN amount ELSE -amount END) <> 0`),
        [],
        key,
      );
      await settle();

      const detail = async () => {
        const found = (await documentDetail(server, tenant, 'invoice', id, () => true))!;
        return [found.paid, found.credited];
      };
      const expected = [money(total - refunded), money(credited)];
      assert.deepEqual(await detail(), expected, key);
      const before = await stored();
      assert.deepEqual(await deliver(), { outcome: 'UNCHANGED' }, key);
      assert.deepEqual(await deliver('2026-07-19T00:00:00Z'), { outcome: 'UNCHANGED' }, key);
      assert.deepEqual([await stored(), await detail()], [before, expected], key);
      assert.equal((await listHeld(server, tenant)).invoices.some(({ invoiceId }) => invoiceId === key), false, key);
    }
  }
});

test('nothing is booked against a sent invoice the ledger refused until it is booked from the held list', async () => {
  const store = postingStore(server, tenant);
  const sale = { billing_date: '2026-07-12' };
  const paid = (id: string) => [{ ...payment(id, '115000'), date: '2026-07-12' }];
  const posting = async (key: string) => (await store.postings()).filter((each) => each.key === key).at(-1)!;
  const refuse = async (invoice: string) => {
    await store.settle((await posting(keyOf('inv', invoice))).id, { state: 'refused', refusal: 'PERIOD_LOCKED through 2026-07-12' });
    await store.holdUnbooked();
  };
  const held = async (invoice: string) => (await listHeld(server, tenant)).invoices.find(({ invoiceId }) => invoiceId === invoice);
  const release = async (invoice: string, bookOn?: string, lockedThrough?: string) => {
    const { content } = (await held(invoice))!;
    const done = await releaseHeld(server, tenant, invoice, content, 'late', { by: 'test', now }, 4, { bookOn, lockedThrough });
    return 'refused' in done ? done : done.outcome === 'HELD' ? done.reason : done.outcome;
  };
  const dated = (invoice: string, id: string) =>
    inTenant(`SELECT p.kind, p.state, p.posting_date::text AS booked, p.true_date::text AS dated FROM postings p
      WHERE p.external_id = '${keyOf('inv', invoice)}'
        OR p.id IN (SELECT posting_id FROM invoice_payments WHERE payment_id = '${id}') ORDER BY p.kind, p.created_at`);

  assert.deepEqual(await send('stuck-1', 'INV-900', [], sale), { outcome: 'ACCEPTED' });
  assert.deepEqual(await send('stuck-1', 'INV-900', [], sale, '2026-07-12T00:00:00Z'), { outcome: 'UNCHANGED' });
  await refuse('stuck-1');
  assert.equal((await held('stuck-1'))!.reason, 'PERIOD_CLOSED');
  assert.deepEqual(await send('stuck-1', 'INV-900', [], sale, '2026-07-12T00:00:00Z'), { outcome: 'UNCHANGED' });
  assert.deepEqual(await send('stuck-1', 'INV-900', paid('stuck-p1'), sale, '2026-07-13T00:00:00Z'), { outcome: 'ACCEPTED' });
  assert.equal((await held('stuck-1'))!.reason, 'PERIOD_CLOSED');
  assert.deepEqual(await dated('stuck-1', 'stuck-p1'), [
    { kind: 'invoice', state: 'refused', booked: '2026-07-12', dated: null },
    { kind: 'payment', state: 'pending', booked: '2026-07-12', dated: null },
  ]);
  assert.equal(await release('stuck-1'), 'UNCHANGED');
  assert.deepEqual(await dated('stuck-1', 'stuck-p1'), [
    { kind: 'invoice', state: 'refused', booked: '2026-07-12', dated: null },
    { kind: 'invoice', state: 'pending', booked: '2026-07-12', dated: null },
    { kind: 'payment', state: 'pending', booked: '2026-07-12', dated: null },
  ]);

  assert.deepEqual(await send('stuck-2', 'INV-901', paid('stuck-p2'), sale), { outcome: 'ACCEPTED' });
  const [{ key }] = await inTenant(`SELECT p.external_id AS key FROM postings p JOIN invoice_payments i
    ON i.tenant_id = p.tenant_id AND i.posting_id = p.id WHERE i.payment_id = 'stuck-p2'`);
  const waiting = await posting(key);
  const claim = () => store.claim(waiting, async () => '');
  assert.equal(await claim(), false);
  await refuse('stuck-2');
  assert.equal(await claim(), false);
  const { content, dismissable } = (await held('stuck-2'))!;
  assert.equal(dismissable, false);
  const dismissed = await dismissHeld(server, tenant, 'stuck-2', content, 'no', { by: 'test', now });
  assert.equal(dismissed !== true && dismissed.refused[0].code, 'not_booked');
  const [{ id: unsold }] = await inTenant("SELECT id FROM documents WHERE source_id = 'stuck-2'");
  const note = { id: randomUUID(), number: 'CN-STUCK', date: '2026-07-13', reason: 'Returned', lines: [{ line: 1, gross: '2300' }] };
  const credited = await addCredit(server, tenant, 'invoice', unsold, note, { by: { operator: 'test' }, now });
  assert.equal(typeof credited === 'object' && credited.refused[0].code, 'entry_refused');
  assert.equal(await release('stuck-2', undefined, '2026-07-12'), 'PERIOD_CLOSED');
  assert.equal(await release('stuck-2', '2026-07-13', '2026-07-12'), 'UNCHANGED');
  assert.equal(await held('stuck-2'), undefined);
  assert.deepEqual(await dated('stuck-2', 'stuck-p2'), [
    { kind: 'invoice', state: 'refused', booked: '2026-07-12', dated: null },
    { kind: 'invoice', state: 'pending', booked: '2026-07-13', dated: '2026-07-12' },
    { kind: 'payment', state: 'pending', booked: '2026-07-13', dated: '2026-07-12' },
  ]);
  await refuse('stuck-2');
  assert.equal((await held('stuck-2'))!.reason, 'PERIOD_CLOSED');
  const { bookings } = await server.withTenant(tenant, (client) => listRefused(client, tenant));
  assert.match(bookings.find(({ key, date }) => key === keyOf('inv', 'stuck-2') && date === '2026-07-13')!.what, /INV-901/);
  assert.equal(await release('stuck-2', '2026-07-13', '2026-07-12'), 'UNCHANGED');
  const redate = (of: string, id: string, day: string) =>
    server.withTenant(of, (client) => client.query('SELECT redate_waiting_payment($1, $2)', [id, day]));
  const unmoved = /only the outcome of a pending posting/;
  await assert.rejects(redate(tenant, waiting.id, '2026-07-01'), unmoved);
  await assert.rejects(redate(tenant, (await posting(keyOf('inv', 'stuck-2'))).id, '2026-07-20'), unmoved);
  await redate(randomUUID(), waiting.id, '2026-07-20');
  assert.equal((await posting(key)).date, '2026-07-13');
  await store.settle((await posting(keyOf('inv', 'stuck-2'))).id, { state: 'booked', entryId: 'e-stuck-2' });
  assert.equal(await claim(), true);
  await inTenant(`UPDATE postings SET sent_at = now() WHERE id = '${waiting.id}'`);
  await assert.rejects(redate(tenant, waiting.id, '2026-07-20'), unmoved);

  const later = { billing_date: '2026-07-20' };
  assert.deepEqual(await send('stuck-3', 'INV-902', paid('stuck-p3'), later), { outcome: 'ACCEPTED' });
  await store.settle((await posting(keyOf('inv', 'stuck-3'))).id, { state: 'refused', refusal: 'NO_ACCOUNT' });
  await store.holdUnbooked();
  assert.equal((await held('stuck-3'))!.reason, 'LEDGER_REFUSED');
  assert.equal((await held('stuck-3'))!.dismissable, false);
  assert.equal(await release('stuck-3', undefined, '2026-07-12'), 'PERIOD_CLOSED');
  assert.equal((await held('stuck-3'))!.reason, 'PERIOD_CLOSED');
  assert.equal(await release('stuck-3', '2026-07-13', '2026-07-12'), 'UNCHANGED');
  assert.deepEqual(await dated('stuck-3', 'stuck-p3'), [
    { kind: 'invoice', state: 'refused', booked: '2026-07-20', dated: null },
    { kind: 'invoice', state: 'pending', booked: '2026-07-20', dated: null },
    { kind: 'payment', state: 'pending', booked: '2026-07-13', dated: '2026-07-12' },
  ]);

  assert.deepEqual(await send('stuck-4', 'INV-903', [], sale), { outcome: 'ACCEPTED' });
  await store.settle((await posting(keyOf('inv', 'stuck-4'))).id, { state: 'refused', refusal: 'NO_ACCOUNT' });
  assert.deepEqual(await send('stuck-4', 'INV-903', [], later, '2026-07-13T00:00:00Z'), { outcome: 'HELD', reason: 'CHANGED' });
  assert.equal(await release('stuck-4'), 'CHANGED');
  const sales = async () => (await store.postings()).filter((each) => each.key === keyOf('inv', 'stuck-4')).length;
  assert.equal(await sales(), 1);
  const { content: changed, dismissable: droppable, booked } = (await held('stuck-4'))!;
  assert.deepEqual([droppable, booked], [true, false]);
  assert.equal(await dismissHeld(server, tenant, 'stuck-4', changed, 'kept as it was', { by: 'test', now }), true);
  await store.holdUnbooked();
  assert.equal((await held('stuck-4'))!.dismissable, false);
  assert.equal(await release('stuck-4'), 'UNCHANGED');
  assert.equal(await sales(), 2);
  assert.equal(await held('stuck-4'), undefined);

  assert.deepEqual(await send('stuck-5', 'INV-904', [], sale), { outcome: 'ACCEPTED' });
  await store.settle((await posting(keyOf('inv', 'stuck-5'))).id, { state: 'refused', refusal: 'NO_ACCOUNT' });
  const taken = await send('stuck-5', 'INV-904', paid('stuck-p2'), sale, '2026-07-13T00:00:00Z');
  assert.deepEqual(taken, { outcome: 'HELD', reason: 'PAYMENT_ID_IN_USE' });
  assert.equal(await release('stuck-5'), 'PAYMENT_ID_IN_USE');
  assert.equal((await store.postings()).filter((each) => each.key === keyOf('inv', 'stuck-5')).length, 1);

  const by = { by: 'test', now };
  const open = async () => (await server.withTenant(tenant, async (client) => (await client.query(openOn, [tenant, '2026-07-31'])).rows)).map(({ number }) => number);
  const listedAsRefused = async (invoice: string) =>
    (await server.withTenant(tenant, (client) => listRefused(client, tenant))).bookings.some(({ key }) => key === keyOf('inv', invoice));
  const leaveOut = async (invoice: string) => leaveOutHeld(server, tenant, invoice, (await held(invoice))!.content, 'sold in error', by);
  assert.deepEqual(await send('stuck-6', 'INV-905', [], sale), { outcome: 'ACCEPTED' });
  await refuse('stuck-6');
  assert.equal((await held('stuck-6'))!.leavable, true);
  assert.equal((await open()).includes('INV-905'), true);
  assert.equal(await leaveOut('stuck-6'), true);
  await store.holdUnbooked();
  assert.equal(await held('stuck-6'), undefined);
  assert.equal((await open()).includes('INV-905'), false);
  assert.equal(await listedAsRefused('stuck-6'), false);
  const [{ id: out }] = await inTenant("SELECT id FROM documents WHERE source_id = 'stuck-6'");
  const page = (await documentDetail(server, tenant, 'invoice', out, () => true))!;
  assert.deepEqual([page.leftOut, page.owing.amount, page.actions, page.leftOutBy!.name, page.leftOutBy!.note], [true, '0', [], 'test', 'sold in error']);
  const listedIn = async (show: 'open' | 'paid' | 'all') =>
    (await documentList(server, tenant, 'invoice', { show, search: 'INV-905' })).documents.length;
  assert.deepEqual([await listedIn('open'), await listedIn('paid'), await listedIn('all')], [0, 0, 1]);
  assert.deepEqual(await send('stuck-6', 'INV-905', [], sale, '2026-07-14T00:00:00Z'), { outcome: 'UNCHANGED' });
  assert.equal(await held('stuck-6'), undefined);
  assert.deepEqual(await send('stuck-7', 'INV-905', [], later), { outcome: 'ACCEPTED' });

  assert.deepEqual(await send('stuck-6', 'INV-905', paid('stuck-p6'), sale, '2026-07-15T00:00:00Z'), { outcome: 'HELD', reason: 'DISMISSED_BEFORE' });
  assert.equal(await release('stuck-6', undefined, '2026-07-12'), 'NUMBER_IN_USE');
  await inTenant("UPDATE documents SET removed_at = now() WHERE source_id = 'stuck-7'");
  assert.equal(await release('stuck-6', undefined, '2026-07-12'), 'PERIOD_CLOSED');
  assert.equal((await open()).includes('INV-905'), false);
  assert.equal(await release('stuck-6', '2026-07-13', '2026-07-12'), 'ACCEPTED');
  assert.deepEqual(await dated('stuck-6', 'stuck-p6'), [
    { kind: 'invoice', state: 'refused', booked: '2026-07-12', dated: null },
    { kind: 'invoice', state: 'pending', booked: '2026-07-13', dated: '2026-07-12' },
    { kind: 'payment', state: 'pending', booked: '2026-07-13', dated: '2026-07-12' },
  ]);

  assert.deepEqual(await send('stuck-8', 'INV-906', paid('stuck-p8'), sale), { outcome: 'ACCEPTED' });
  await refuse('stuck-8');
  assert.equal((await held('stuck-8'))!.leavable, false);
  const kept = await leaveOut('stuck-8');
  assert.equal(kept !== true && kept.refused[0].code, 'recorded');
  await assert.rejects(inTenant("UPDATE documents SET removed_at = now() WHERE source_id = 'stuck-8'"), /a payment is not left out/);

  assert.deepEqual(await send('stuck-9', 'INV-907', [], sale), { outcome: 'ACCEPTED' });
  await refuse('stuck-9');
  assert.equal(await leaveOut('stuck-9'), true);
  assert.deepEqual(await send('stuck-9', 'INV-907', [], later, '2026-07-13T00:00:00Z'), { outcome: 'HELD', reason: 'DISMISSED_BEFORE' });
  assert.equal((await held('stuck-9'))!.booked, false);
  const manual = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    SELECT tenant_id, '${manual}', kind, number, party, document_date, currency FROM documents WHERE source_id = 'stuck-9'`);
  assert.equal(await release('stuck-9'), 'NUMBER_IN_USE');
  await inTenant(`UPDATE documents SET removed_at = now() WHERE id = '${manual}'`);
  await inTenant("UPDATE sent_invoices SET unbooked_number = 'INV-907' WHERE source_id = 'stuck-7'");
  assert.equal(await release('stuck-9'), 'NUMBER_IN_USE');
  await inTenant("UPDATE sent_invoices SET unbooked_number = NULL WHERE source_id = 'stuck-7'");
  assert.equal(await release('stuck-9'), 'CHANGED');
  assert.deepEqual((await dated('stuck-9', 'none')).map(({ state }) => state), ['refused', 'pending']);
  const taken9 = await leaveOut('stuck-9');
  assert.equal(taken9 !== true && taken9.refused[0].code, 'not_leavable');

  assert.deepEqual(await send('stuck-10', 'INV-908', [], sale), { outcome: 'ACCEPTED' });
  const [{ id: early10 }] = await inTenant("SELECT id FROM documents WHERE source_id = 'stuck-10'");
  const early = { id: randomUUID(), number: 'CN-EARLY', date: '2026-07-13', reason: 'Returned', lines: [{ line: 1, gross: '2300' }] };
  assert.equal(await addCredit(server, tenant, 'invoice', early10, early, { by: { operator: 'test' }, now }), 'saved');
  await refuse('stuck-10');
  const stale = await leaveOutHeld(server, tenant, 'stuck-10', 'an earlier copy', 'sold in error', by);
  assert.equal(stale !== true && stale.refused[0].code, 'held_changed');
  const credited10 = await leaveOut('stuck-10');
  assert.equal(credited10 !== true && credited10.refused[0].code, 'recorded');

  assert.deepEqual(await send('stuck-11', 'INV-909', [], sale), { outcome: 'ACCEPTED' });
  await store.settle((await posting(keyOf('inv', 'stuck-11'))).id, { state: 'conflicted' });
  assert.deepEqual(await send('stuck-11', 'INV-909', [], later, '2026-07-13T00:00:00Z'), { outcome: 'HELD', reason: 'CHANGED' });
  assert.equal((await held('stuck-11'))!.booked, false);

  assert.deepEqual(await send('stuck-12', 'INV-912', [], sale), { outcome: 'ACCEPTED' });
  const unmapped = { ...payment('stuck-p12', '100'), gateway: 'never' };
  assert.deepEqual(await send('stuck-12', 'INV-912', [unmapped], sale), { outcome: 'HELD', reason: 'UNKNOWN_GATEWAY' });
  assert.equal(await dismissHeld(server, tenant, 'stuck-12', (await held('stuck-12'))!.content, 'not ours', by), true);
  await refuse('stuck-12');
  assert.equal(await leaveOut('stuck-12'), true);
  const [{ id: gone }] = await inTenant("SELECT id FROM documents WHERE source_id = 'stuck-12'");
  assert.deepEqual((await documentDetail(server, tenant, 'invoice', gone, () => true))!.actions, []);
  assert.equal(await bookLeftOut(server, tenant, gone, JSON.stringify(['never', 'stuck-p12']), by, 4), undefined);
});

test('a sale dated before the books and paid after they start is booked in them only when the owner names the day', async () => {
  const unmatched = { outcome: 'HELD', reason: 'BEFORE_OPENING_UNMATCHED' };
  const before = { billing_date: '2026-06-30' };
  const paid = (id: string, date = '2026-07-09') => [{ ...payment(id, '115000'), date }];
  assert.deepEqual(await send('march', 'INV-400', paid('march-p'), before), unmatched);
  assert.deepEqual(await send('old', 'INV-401', paid('old-p', '2026-07-01'), before), { outcome: 'ACCEPTED' });
  const part = [{ ...payment('part-p', '100'), date: '2026-07-01' }, { ...payment('part-q', '114900'), date: '2026-07-09' }];
  assert.deepEqual(await send('part', 'INV-402', part, before), unmatched);
  assert.deepEqual(await send('older', 'INV-403', paid('older-p'), { billing_date: '2020-01-01' }), unmatched);

  const item = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${item}', 'invoice', 'inv - 400', 'Someone Else', '2026-06-30', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${item}', 1, id, 100000, 15000, 115000 FROM accounts WHERE code = '200'`);
  const same = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${same}', 'invoice', 'OLD-1', ' example  ltd ', '2026-06-30', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${same}', 1, id, 100000, 15000, 115000 FROM accounts WHERE code = '200'`);
  const other = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${other}', 'invoice', 'OLD-2', 'Example Ltd', '2026-06-30', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${other}', 1, id, 100, 0, 100 FROM accounts WHERE code = '200'`);
  const since = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${since}', 'invoice', 'NEW-1', 'Example Ltd', '2026-07-02', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${since}', 1, id, 100000, 15000, 115000 FROM accounts WHERE code = '200'`);
  const listed = await listHeld(server, tenant);
  const of = (invoice: string) => listed.invoices.find(({ invoiceId }) => invoiceId === invoice)!;
  assert.deepEqual([listed.openedOn, of('march').alike], ['2026-07-01', ['inv - 400', 'OLD-1']]);
  assert.deepEqual(of('older').alike, ['OLD-1']);
  const said: string[] = [];
  const output = { say: (line: string) => said.push(line), warn: (line: string) => said.push(line) };
  const values = { tenant, invoice: 'march', content: of('march').content, note: 'billed in June' };
  await heldCommands['held release']!.act({ database: server }, values, output, {} as Host, {});
  assert.match(said.join(), /still held: BEFORE_OPENING_UNMATCHED; .*--book-on=2026-07-11/);
  await heldCommands['held list']!.act({ database: server }, { tenant }, output, {} as Host, {});
  assert.match(said.join('\n'), /"invoice":"march".*"alike":\["inv - 400","OLD-1"\]/);
  assert.deepEqual(listed.leftOut.invoices.map(({ number }) => number), ['INV-401', 'INV-7']);

  const release = async (invoice: string, bookOn?: string) => {
    const done = await releaseHeld(server, tenant, invoice, of(invoice).content, 'billed in June', { by: 'test', now }, 4, { bookOn });
    return 'refused' in done ? done.refused[0]!.code : done.outcome === 'HELD' ? done.reason : done.outcome;
  };
  assert.equal(await release('march'), 'BEFORE_OPENING_UNMATCHED');
  assert.equal(await release('march', '2026-07-02'), 'BEFORE_OPENING_UNMATCHED');
  assert.equal(await release('older', '2026-07-11'), 'gst_before_books');
  assert.equal(of('part').reason, 'PAID_BEFORE_OPENING');
  assert.equal(await release('part'), 'PAID_BEFORE_OPENING');
  assert.equal(await release('part', '2026-07-11'), 'paid_before_opening');
  const stillHeld = (await listHeld(server, tenant)).invoices.filter(({ invoiceId }) => invoiceId === 'part' || invoiceId === 'older');
  assert.deepEqual(stillHeld.map(({ reason }) => reason), ['BEFORE_OPENING_UNMATCHED', 'PAID_BEFORE_OPENING']);
  assert.equal(await release('march', '2026-07-11'), 'ACCEPTED');
  const owing = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${owing}', 'invoice', 'INV-402', 'Example Ltd', '2026-06-30', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${owing}', 1, id, 99913, 14987, 114900 FROM accounts WHERE code = '200'`);
  assert.equal(await release('part'), 'PERIOD_CLOSED');
  assert.equal(await release('part', '2026-07-11'), 'ACCEPTED');
  assert.deepEqual(
    await inTenant(`SELECT i.payment_id AS payment, i.amount::int AS amount FROM invoice_payments i
      JOIN documents d ON d.id = i.document_id WHERE d.source_id = 'part'`),
    [{ payment: 'part-q', amount: 114900 }],
  );
  assert.deepEqual(
    await inTenant(`SELECT p.kind, p.posting_date::text AS booked, p.true_date::text AS dated FROM postings p
      WHERE p.external_id = '${keyOf('inv', 'march')}'
        OR p.id IN (SELECT posting_id FROM invoice_payments WHERE payment_id = 'march-p') ORDER BY p.kind`),
    [
      { kind: 'invoice', booked: '2026-07-11', dated: '2026-06-30' },
      { kind: 'payment', booked: '2026-07-11', dated: '2026-07-09' },
    ],
  );

  await inTenant(`INSERT INTO book_closes (tenant_id, seq, to_date, user_id)
    SELECT tenant_id, seq + 1, '2026-05-31', user_id FROM book_closes WHERE tenant_id = '${tenant}' ORDER BY seq DESC LIMIT 1`);
  assert.deepEqual(await send('after', 'INV-404', paid('after-p'), before), unmatched);
  const open = (await listHeld(server, tenant)).invoices.find(({ invoiceId }) => invoiceId === 'after')!;
  const asked = { tenant, invoice: 'after', content: open.content, note: 'billed in June' };
  await heldCommands['held release']!.act({ database: server }, asked, output, {} as Host, {});
  assert.match(said.at(-1)!, /--book-on=2026-07-02/);
  await heldCommands['held release']!.act({ database: server }, { ...asked, 'book-on': '2026-07-02' }, output, {} as Host, {});
  assert.equal(said.at(-1), 'released');

  assert.deepEqual(await send('gate', 'INV-405', paid('gate-p'), before), unmatched);
  const gateway = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${gateway}', 'invoice', 'INV-405', 'Example Ltd', '2026-06-30', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${gateway}', 1, id, 100000, 15000, 115000 FROM accounts WHERE code = '200'`);
  const entered = (await listHeld(server, tenant)).invoices.find(({ invoiceId }) => invoiceId === 'gate')!;
  assert.deepEqual(entered.alike, []);
  const done = await releaseHeld(server, tenant, 'gate', entered.content, 'billed in June', { by: 'test', now }, 4, { bookOn: '2026-07-02' });
  assert.ok('matched' in done && done.matched === 'Example Ltd');
  assert.deepEqual(
    await inTenant(`SELECT p.kind, a.code, l.side, l.amount::int AS amount FROM postings p
      JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id
      JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
      WHERE p.external_id = '${keyOf('inv', 'gate')}'
        OR p.id IN (SELECT posting_id FROM invoice_payments WHERE payment_id = 'gate-p') ORDER BY l.side`),
    [
      { kind: 'payment', code: '610', side: 'credit', amount: 115000 },
      { kind: 'payment', code: '620', side: 'debit', amount: 115000 },
    ],
  );

  assert.deepEqual(await send('gate', 'INV-405', paid('gate-p'), { billing_date: '2026-06-29' }, '2026-07-13T00:00:00Z'), { outcome: 'HELD', reason: 'CHANGED' });
  assert.equal((await listHeld(server, tenant)).invoices.find(({ invoiceId }) => invoiceId === 'gate')!.booked, true);

  assert.deepEqual(await send('short', 'INV-406', paid('short-p'), before), unmatched);
  const short = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${short}', 'invoice', 'INV-406', 'Example Ltd', '2026-06-30', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${short}', 1, id, 100, 0, 100 FROM accounts WHERE code = '200'`);
  const warned = (await listHeld(server, tenant)).invoices.find(({ invoiceId }) => invoiceId === 'short')!;
  assert.deepEqual(warned.alike, ['INV-406', 'OLD-1']);
  const pressed = async (invoiceId: string) => {
    const { content } = (await listHeld(server, tenant)).invoices.find((one) => one.invoiceId === invoiceId)!;
    const result = await releaseHeld(server, tenant, invoiceId, content, 'checked', { by: 'test', now }, 4, { bookOn: '2026-07-02' });
    return 'refused' in result ? result.refused.map(({ code, value }) => [code, value]) : result.outcome;
  };
  const differs = (value: string) => [['open_item_differs', value]];
  assert.deepEqual(await pressed('short'), differs('but another amount (1.00, not 1150.00)'));

  const alikeOfGate = async () => (await listHeld(server, tenant)).invoices.find(({ invoiceId }) => invoiceId === 'other')!.alike;
  assert.deepEqual(await send('other', 'INV-407', paid('other-p'), before), unmatched);
  const addNamed = (party: string) => inTenant(`WITH item AS (
      INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
      VALUES ('${tenant}', '${randomUUID()}', 'invoice', 'INV-407', '${party}', '2026-06-30', 'NZD') RETURNING tenant_id, id)
    INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT item.tenant_id, item.id, 1, a.id, 115000, 0, 115000 FROM item, accounts a WHERE a.code = '200'`);
  await addNamed('Another Ltd');
  assert.equal((await alikeOfGate()).includes('INV-407'), false);
  await addNamed('Example Ltd');
  assert.ok((await alikeOfGate()).includes('INV-407'));
  assert.deepEqual(await pressed('other'), differs('and so does another open invoice'));

  assert.deepEqual(await send('dollars', 'INV-408', paid('dollars-p'), before), unmatched);
  await inTenant(`WITH item AS (
      INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
      VALUES ('${tenant}', '${randomUUID()}', 'invoice', 'INV-408', 'Example Ltd', '2026-06-30', 'USD') RETURNING tenant_id, id)
    INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross, home_net, home_tax, home_gross)
    SELECT item.tenant_id, item.id, 1, a.id, 115000, 0, 115000, 190000, 0, 190000 FROM item, accounts a WHERE a.code = '200'`);
  assert.deepEqual(await pressed('dollars'), differs('but another currency (USD, not NZD)'));

  assert.deepEqual(await send('settled', 'INV-409', paid('settled-p'), before), unmatched);
  const settled = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${settled}', 'invoice', 'INV-409', 'Example Ltd', '2026-06-30', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${settled}', 1, id, 115000, 0, 115000 FROM accounts WHERE code = '200'`);
  const [bankAccount, upload, bankLine, match] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await inTenant(`INSERT INTO bank_accounts (tenant_id, id, account_id, label, currency, first_date, mapping)
    SELECT '${tenant}', '${bankAccount}', id, 'x', 'NZD', '2026-07-01', '{}' FROM accounts a WHERE a.tenant_id = '${tenant}'
      AND NOT EXISTS (SELECT FROM bank_accounts b WHERE b.account_id = a.id) LIMIT 1;
    INSERT INTO bank_uploads (tenant_id, id, bank_account_id, source, file_sha256)
    VALUES ('${tenant}', '${upload}', '${bankAccount}', 'file', sha256('settled'));
    INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    VALUES ('${tenant}', '${bankLine}', '${bankAccount}', '${upload}');
    INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency, description)
    VALUES ('${tenant}', '${bankLine}', '${bankAccount}', 1, '2026-07-09', 100, 'NZD', 'x');
    INSERT INTO bank_matches (tenant_id, id, line_id, line_version, posting_id)
    SELECT '${tenant}', '${match}', '${bankLine}', 1, posting_id FROM invoice_payments WHERE payment_id = 'gate-p';
    INSERT INTO allocations (tenant_id, match_id, position, document_id, amount)
    VALUES ('${tenant}', '${match}', 1, '${settled}', 50)`);
  assert.deepEqual(await pressed('settled'), differs('and already has a payment or credit'));

  assert.deepEqual(await send('spelt', 'INV-410', paid('spelt-p'), before), unmatched);
  await inTenant(`WITH item AS (
      INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
      VALUES ('${tenant}', '${randomUUID()}', 'invoice', 'INV-410', 'Exampel Limited', '2026-06-30', 'NZD') RETURNING tenant_id, id)
    INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT item.tenant_id, item.id, 1, a.id, 115000, 0, 115000 FROM item, accounts a WHERE a.code = '200'`);
  const spelt = (await listHeld(server, tenant)).invoices.find(({ invoiceId }) => invoiceId === 'spelt')!;
  const taken = await releaseHeld(server, tenant, 'spelt', spelt.content, 'checked', { by: 'test', now }, 4, { bookOn: '2026-07-02' });
  assert.ok('matched' in taken && taken.matched === 'Exampel Limited');
});

test('choosing an account for a gateway marks it and maps the code, or does neither', async () => {
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type)
    VALUES ('${tenant}', '${randomUUID()}', '627', 'Transfers', 'asset'), ('${tenant}', '${randomUUID()}', '628', 'Fees', 'expense')`);
  const chooser = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${tenant}', '${chooser}', 'Sam')`);
  const choose = (gateway: string, code: string) => chooseGateway(server, tenant, { gateway, currency: 'NZD', code }, { by: { user: chooser }, now });
  const refused = await choose('transfer', '628');
  assert.equal(typeof refused !== 'boolean' && refused.refused[0]!.code, 'role_type');
  for (const [gateway, currency, refusal] of [['Bad Code', 'NZD', 'gateway'], ['transfer', 'GBP', 'currency']] as const) {
    const answer = await chooseGateway(server, tenant, { gateway, currency, code: '627' }, { by: { user: chooser }, now });
    assert.equal(typeof answer !== 'boolean' && answer.refused[0]!.code, refusal);
  }
  assert.deepEqual(await inTenant("SELECT role FROM accounts WHERE code = '627'"), [{ role: null }]);
  assert.equal(await choose('transfer', '627'), true);
  assert.equal(await choose('transfer', '627'), false);
  const { gateways, accounts } = await gatewayOverview(server, tenant);
  assert.deepEqual(gateways.filter(({ gateway, currency }) => currency === 'NZD' && ['card', 'transfer'].includes(gateway)), [
    { gateway: 'card', currency: 'NZD', code: '620', paid: true },
    { gateway: 'transfer', currency: 'NZD', code: '627', paid: false },
  ]);
  assert.equal(accounts.find(({ code }) => code === '627')?.clearing, true);
  assert.equal(accounts.some(({ code }) => code === '628'), false);
  for (const [side, amount, state] of [['debit', 5000, 'pending'], ['credit', 1200, 'pending'], ['debit', 700, 'refused'], ['debit', 900, 'conflicted']] as const) {
    const posting = randomUUID();
    await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
      VALUES ('${tenant}', '${posting}', 'journal', 'acc:journal/${posting}', '2026-07-09');
      INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
      SELECT '${tenant}', '${posting}', 1, id, '${side}', ${amount}, 'NZD' FROM accounts WHERE code = '627';
      UPDATE postings SET state = '${state}' WHERE id = '${posting}'`);
  }
  assert.equal(await choose('transfer', '620'), true);
  await chooseGateway(server, tenant, { gateway: 'card', currency: 'EUR', code: '627' }, { by: { user: chooser }, now });
  const after = await gatewayOverview(server, tenant);
  assert.deepEqual(after.accounts.find(({ code }) => code === '627')!.balances, [{ amount: '3800', currency: 'NZD', decimals: 2 }]);
  assert.deepEqual(after.gateways.filter(({ gateway, currency }) => gateway === 'transfer' || currency === 'EUR'), [
    { gateway: 'card', currency: 'EUR', code: '627', paid: false },
    { gateway: 'transfer', currency: 'NZD', code: '620', paid: false },
  ]);
});

test('typed invoices are numbered without a gap, never taken over by a billing one, and a refused one owes nothing', async () => {
  const context = { by: { operator: 'test' }, now, maxAgeDays: 4 };
  const typed = async (account: string) => {
    const id = randomUUID();
    const fields = readInvoiceFields({ customer: 'Example Ltd', date: '2026-07-18', lines: [{ account, amount: '11500', taxCode: 'standard_sale', tax: '1500' }] })!;
    await createInvoiceDraft(server, tenant, id, fields, context);
    return { id, revision: 1 };
  };
  const approve = (asked: { id: string; revision: number; lockedThrough?: string; bookOn?: string }) => approveInvoice(server, null, tenant, asked, context);

  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ('${tenant}', '${randomUUID()}', '210', 'x', 'income')`);
  const wrong = await approve(await typed('999'));
  assert.equal((wrong as Refused).refused[0]!.code, 'account');
  const [first, second] = [await typed('210'), await typed('210')];
  assert.deepEqual(await approveInvoice(server, null, randomUUID(), first, context), { stale: 'unknown' });
  assert.deepEqual(await approve({ ...first, revision: 2 }), { stale: 'changed' });
  const approved = await Promise.all([approve(first), approve(second), approve(first)]);
  assert.deepEqual(approved.map((answer) => 'number' in answer && answer.number).sort().filter((number, index, all) => number !== all[index - 1]), ['INV-0001', 'INV-0002']);
  assert.deepEqual(approved[2], approved[0]);
  assert.deepEqual(await approve(first), approved[0]);
  const shownRaised = (await documentDetail(server, tenant, 'invoice', first.id, () => true))!;
  assert.deepEqual([shownRaised.raisedHere, shownRaised.carriedIn], [true, undefined]);
  assert.deepEqual(await planInvoice(server, tenant, first, context), { stale: 'changed' });
  assert.equal((await listInvoiceDrafts(server, tenant)).drafts.some(({ id }) => id === first.id), false);
  await assert.rejects(inTenant(`UPDATE invoice_drafts SET note = 'x' WHERE id = '${first.id}'`), { code: 'P0001' });

  await assert.rejects(inTenant(`UPDATE invoice_drafts SET discarded_at = now() WHERE id = '${first.id}'`), { code: 'P0001' });
  assert.equal(await discardInvoiceDraft(server, tenant, first.id, context), false);
  assert.deepEqual(await changeInvoiceDraft(server, tenant, first.id, 1, readInvoiceFields({})!, context), { refused: 'unknown' });

  const billed = { billing_date: '2026-07-18', total: nzd('11500'), tax_total: nzd('1500'), lines: [{ ...line, net: nzd('10000'), tax: nzd('1500') }] };
  assert.deepEqual(await send('b0', 'INV-0003', [], billed), { outcome: 'ACCEPTED' });
  const locked = await typed('210');
  const late = { ...context, lockedThrough: '2026-07-18' };
  assert.equal(((await approve({ ...locked, ...late })) as Refused).refused[0]!.code, 'period_locked');
  const moved = await approve({ ...locked, ...late, bookOn: '2026-07-19' });
  assert.equal('number' in moved && moved.number, 'INV-0004');
  assert.deepEqual(
    await inTenant(`SELECT p.posting_date::text AS posted, d.document_date::text AS dated FROM postings p
      JOIN documents d ON d.tenant_id = p.tenant_id AND d.id = '${locked.id}' WHERE p.external_id = 'acc:inv/${locked.id}/1'`),
    [{ posted: '2026-07-19', dated: '2026-07-18' }],
  );

  await inTenant("UPDATE documents SET removed_at = now() WHERE number = 'INV-0003'");
  const fifth = await typed('210');
  const planned = await planInvoice(server, tenant, fifth, { ...context, lockedThrough: '2026-07-18' });
  assert.equal('moved' in planned && planned.moved?.bookedOn, '2026-07-19');
  assert.ok('number' in planned);
  assert.deepEqual([planned.number, planned.warnings.map(({ code }) => code)], ['INV-0005', ['likely_invoice', 'likely_invoice', 'likely_invoice']]);
  await inTenant("UPDATE sent_invoices SET unbooked_number = 'inv-0005' WHERE source_id = 'b0'");
  const skipped = await planInvoice(server, tenant, fifth, { ...context, lockedThrough: '2026-07-18' });
  assert.equal('number' in skipped && skipped.number, 'INV-0006');
  await inTenant("UPDATE sent_invoices SET unbooked_number = NULL WHERE source_id = 'b0'");

  const settings = { ...usualSettings, addressLines: ['12 Sample Street'], prefix: 'JOB-' };
  await setInvoiceSettings(server, tenant, settings, context);
  await setInvoiceSettings(server, tenant, settings, context);
  assert.deepEqual(await invoiceSettings(server, tenant), settings);
  assert.deepEqual(await invoiceSettings(server, randomUUID()), usualSettings);
  const prefixed = await planInvoice(server, tenant, fifth, { ...context, lockedThrough: '2026-07-18' });
  assert.equal('number' in prefixed && prefixed.number, 'JOB-0005');
  assert.deepEqual(await inTenant("SELECT count(*)::int AS saved FROM events WHERE action = 'invoice_settings_set'"), [{ saved: 1 }]);
  await setInvoiceSettings(server, tenant, usualSettings, context);

  const number = (approved[0] as { number: string }).number;
  assert.deepEqual(await send('b1', number, [], billed), { outcome: 'HELD', reason: 'NUMBER_IN_USE' });
  assert.deepEqual(await inTenant(`SELECT source_id FROM documents WHERE id = '${first.id}'`), [{ source_id: null }]);

  const [posting] = await inTenant(`SELECT id FROM postings WHERE external_id = 'acc:inv/${first.id}/1'`);
  const lines = await inTenant(`SELECT a.code, l.side, l.amount::int FROM posting_lines l
    JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id WHERE l.posting_id = '${posting!.id}' ORDER BY a.code`);
  assert.deepEqual(lines.map(({ code, side, amount }) => `${side} ${code} ${amount}`), ['credit 210 10000', 'debit 610 11500', 'credit 830 1500']);
  const payable = () => server.withTenant(tenant, async (client) => (await client.query(`SELECT FROM documents d WHERE d.tenant_id = $1 AND d.id = $2 AND ${payableFromBank}`, [tenant, first.id])).rows.length);
  assert.equal(await payable(), 1);
  await postingStore(server, tenant).settle(String(posting!.id), { state: 'refused', refusal: 'PERIOD_LOCKED' });
  assert.equal(await payable(), 0);
  const { bookings } = await server.withTenant(tenant, (client) => listRefused(client, tenant));
  const listed = bookings.find(({ key }) => key === `acc:inv/${first.id}/1`);
  assert.deepEqual([listed?.what, listed?.step, listed?.action], [`Invoice ${(approved[0] as { number: string }).number}, Example Ltd`, 'invoice', 'Book it again. Nothing is owed on it until the books take it.']);
  assert.equal(await server.withTenant(tenant, (client) => unheldAmong(client, tenant, [first.id])), 'invoice');
  const note = { id: randomUUID(), number: 'CN-TYPED', date: '2026-07-19', reason: 'Returned', lines: [{ line: 1, gross: '11500' }] };
  const credited = await addCredit(server, tenant, 'invoice', first.id, note, context);
  assert.equal(typeof credited === 'object' && 'refused' in credited && credited.refused[0]!.code, 'entry_refused');

  const owner = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${tenant}', '${owner}', 'Sam')`);
  const asked = { tenant, posting: listed!.posting, user: owner, now };
  const dealt = await markDealt(server, { ...asked, note: 'Entered by hand' });
  assert.equal(typeof dealt === 'object' && dealt.refused[0]!.code, 'book_again');
  const blind = await bookInvoiceAgain(server, { ...asked, late });
  assert.equal(typeof blind === 'object' && blind.refused[0]!.code, 'period_locked');
  const named = { ...asked, late: { ...late, bookOn: '2026-07-19' } };
  assert.deepEqual([await bookInvoiceAgain(server, named), await bookInvoiceAgain(server, named)], ['booked', 'booked']);
  assert.deepEqual(
    await inTenant(`SELECT state, posting_date::text AS posted, true_date::text AS dated, (SELECT count(*)::int FROM posting_lines l
      WHERE l.tenant_id = p.tenant_id AND l.posting_id = p.id) AS lines FROM postings p
      WHERE external_id = 'acc:inv/${first.id}/1' ORDER BY state = 'refused'`),
    [{ state: 'pending', posted: '2026-07-19', dated: '2026-07-18', lines: 3 }, { state: 'refused', posted: '2026-07-18', dated: null, lines: 3 }],
  );
  assert.equal(await payable(), 1);
  assert.equal(await server.withTenant(tenant, (client) => unheldAmong(client, tenant, [first.id])), undefined);
  const [made] = await inTenant(`SELECT id FROM postings WHERE external_id = 'acc:inv/${first.id}/1' AND state = 'pending'`);
  assert.deepEqual(await inTenant(`SELECT a.code, l.side, l.amount::int FROM posting_lines l
    JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id WHERE l.posting_id = '${made!.id}' ORDER BY a.code`), lines);

  const [sent] = await inTenant(`SELECT id FROM postings WHERE external_id = (SELECT sale_key FROM sent_invoices WHERE source_id = 'b0')`);
  await postingStore(server, tenant).settle(String(sent!.id), { state: 'refused', refusal: 'PERIOD_LOCKED' });
  const untyped = await bookInvoiceAgain(server, { ...named, posting: String(sent!.id) });
  assert.equal(typeof untyped === 'object' && untyped.refused[0]!.code, 'dealt_already');

  const [waiting] = [await typed('210')];
  const voiding = () => voidDocument(server, null, tenant, { kind: 'invoice', id: waiting.id, reason: 'entered twice' }, context);
  const actions = async () => (await documentDetail(server, tenant, 'invoice', waiting.id, () => true))!.actions.filter((action) => action === 'void');
  const allowed = async (permission: string) => (await documentDetail(server, tenant, 'invoice', waiting.id, (asked) => asked === permission))!.actions.includes('void');
  const gone = await approve(waiting);
  assert.equal(((await voiding()) as Refused).refused[0]!.code, 'not_booked');
  const settle = async (key: string, settled: Parameters<ReturnType<typeof postingStore>['settle']>[1]) => {
    const [waits] = await inTenant(`SELECT id FROM postings WHERE external_id = '${key}' AND state = 'pending'`);
    await postingStore(server, tenant).settle(String(waits!.id), settled);
  };
  await settle(`acc:inv/${waiting.id}/1`, { state: 'booked', entryId: randomUUID() });
  assert.deepEqual([await allowed('sales.invoices.void'), await allowed('purchases.bills.void')], [true, false]);
  const asBill = await voidDocument(server, null, tenant, { kind: 'bill', id: waiting.id, reason: 'entered twice' }, context);
  assert.deepEqual(asBill, { unknown: true });
  assert.deepEqual(await voidDocument(server, null, randomUUID(), { kind: 'invoice', id: waiting.id, reason: 'entered twice' }, context), { unknown: true });
  const [noted] = [await typed('210')];
  await approve(noted);
  await settle(`acc:inv/${noted.id}/1`, { state: 'booked', entryId: randomUUID() });
  const kept = { ...note, id: randomUUID(), number: 'CN-TYPED-2' };
  await addCredit(server, tenant, 'invoice', noted.id, kept, context);
  assert.equal(((await voidDocument(server, null, tenant, { kind: 'invoice', id: noted.id, reason: 'entered twice' }, context)) as Refused).refused[0]!.code, 'invoice_credited');
  const [credit] = await inTenant(`SELECT id, external_id FROM postings WHERE kind = 'credit' AND state = 'pending' ORDER BY created_at DESC LIMIT 1`);
  await postingStore(server, tenant).settle(String(credit!.id), { state: 'booked', entryId: randomUUID() });
  await undoCredit(server, null, tenant, 'invoice', { document: noted.id, credit: kept.id }, context);
  const [undone] = await inTenant(`SELECT id FROM postings WHERE external_id = '${String(credit!.external_id)}/void'`);
  await postingStore(server, tenant).settle(String(undone!.id), { state: 'refused', refusal: 'PERIOD_LOCKED' });
  const uncredited = (await server.withTenant(tenant, (client) => listRefused(client, tenant))).bookings.find(({ posting }) => posting === String(undone!.id))!;
  assert.deepEqual([uncredited.invoice, uncredited.action === 'Void the invoice again.'], [undefined, false]);
  assert.equal(((await voidDocument(server, null, tenant, { kind: 'invoice', id: waiting.id, reason: 'entered twice', lockedThrough: '2026-07-18' }, context)) as Refused).refused[0]!.code, 'period_locked');
  const [raised] = await inTenant(`SELECT d.id FROM documents d WHERE d.kind = 'invoice' AND d.source_id IS NOT NULL AND d.removed_at IS NULL
    AND NOT EXISTS (SELECT FROM invoice_payments p WHERE p.tenant_id = d.tenant_id AND p.document_id = d.id)
    AND NOT EXISTS (SELECT FROM credit_notes c WHERE c.tenant_id = d.tenant_id AND c.document_id = d.id) LIMIT 1`);
  const sentOne = await voidDocument(server, null, tenant, { kind: 'invoice', id: String(raised!.id), reason: 'entered twice' }, context);
  assert.equal((sentOne as Refused).refused[0]!.code, 'open_item');
  assert.deepEqual(await voiding(), { id: waiting.id });
  await settle(`acc:inv/${waiting.id}/1/void`, { state: 'refused', refusal: 'PERIOD_LOCKED' });
  const open = await server.withTenant(tenant, (client) => listRefused(client, tenant));
  const reversal = open.bookings.find(({ key }) => key === `acc:inv/${waiting.id}/1/void`);
  assert.deepEqual([reversal?.action, reversal?.invoice], ['Void the invoice again.', waiting.id]);
  assert.deepEqual(await actions(), ['void']);
  const rowsOf = async (id: string, show: 'open' | 'paid' | 'all') =>
    (await documentList(server, tenant, 'invoice', { show })).documents.filter((row) => row.id === id).map(({ isVoid, voidRefused, owing }) => [isVoid, voidRefused, owing.amount]);
  assert.deepEqual(await rowsOf(waiting.id, 'all'), [[undefined, true, '11500']]);
  assert.equal((await documentDetail(server, tenant, 'invoice', waiting.id, () => true))!.voidRefused, true);
  assert.deepEqual(await voiding(), { id: waiting.id });
  const dropped = await typed('210');
  await approve(dropped);
  await settle(`acc:inv/${dropped.id}/1`, { state: 'refused', refusal: 'PERIOD_LOCKED' });
  const listedSale = async () => (await server.withTenant(tenant, (client) => listRefused(client, tenant))).bookings.some(({ key }) => key === `acc:inv/${dropped.id}/1`);
  assert.equal(await listedSale(), true);
  assert.deepEqual(await voidDocument(server, null, tenant, { kind: 'invoice', id: dropped.id, reason: 'entered twice' }, context), { id: dropped.id });
  assert.equal(await listedSale(), false);
  assert.deepEqual([await rowsOf(dropped.id, 'all'), await rowsOf(dropped.id, 'open'), await rowsOf(dropped.id, 'paid')], [[[true, undefined, '0']], [], []]);
  const next = await approve(await typed('210'));
  assert.ok('number' in gone && 'number' in next && gone.number !== next.number);

  const zero = randomUUID();
  const abroad = [{ account: '210', amount: '5000', taxCode: 'zero_sale', taxReason: 'exported_goods' }];
  await createInvoiceDraft(server, tenant, zero, readInvoiceFields({ customer: 'Example Ltd', date: '2026-07-20', lines: abroad })!, context);
  assert.ok('number' in (await approve({ id: zero, revision: 1 })));
  assert.deepEqual(await inTenant(`SELECT code, reason, tax::text FROM tax_rows WHERE document_id = '${zero}'`), [{ code: 'zero_sale', reason: 'exported_goods', tax: '0' }]);
  await setInvoiceSettings(server, tenant, { ...usualSettings, prefix: 'JOB-' }, context);
  const renamed = await typed('210');
  const given = await approve(renamed);
  assert.ok('number' in given);
  assert.match(given.number, /^JOB-\d{4}$/);
  assert.deepEqual(await inTenant(`SELECT number FROM documents WHERE id = '${renamed.id}'`), [{ number: given.number }]);
  await setInvoiceSettings(server, tenant, usualSettings, context);
});

test('an address or email given at approval is saved on a customer who has neither, and on nobody else', async () => {
  const context = { by: { operator: 'test' }, now, maxAgeDays: 4 };
  const large = async (customer: string, amount = '120000') => {
    const id = randomUUID();
    const lines = [{ account: '210', amount, taxCode: 'standard_sale' }];
    await createInvoiceDraft(server, tenant, id, readInvoiceFields({ customer, date: '2026-07-19', lines })!, context);
    return { id, revision: 1 };
  };
  const contact = () => inTenant(`SELECT email, address_lines AS address FROM contacts WHERE name = 'Large Buyer Ltd'`);
  const approve = (asked: { id: string; revision: number }, email?: string) =>
    approveInvoice(server, null, tenant, { ...asked, ...(email !== undefined && { buyer: { email, addressLines: [] } }) }, context);
  const first = await large('Large Buyer Ltd');
  assert.equal(((await approve(first)) as Refused).refused[0]!.code, 'buyer_contact');
  assert.deepEqual(await contact(), []);
  const planned = await planInvoice(server, tenant, { ...first, buyer: { email: 'accounts@large.example', addressLines: [] } }, context);
  assert.ok(!('refused' in planned) && !('stale' in planned));
  assert.ok('number' in (await approve(first, 'accounts@large.example')));
  assert.deepEqual(await contact(), [{ email: 'accounts@large.example', address: [] }]);
  assert.ok('number' in (await approve(await large('Large Buyer Ltd'), 'other@large.example')));
  assert.deepEqual(await contact(), [{ email: 'accounts@large.example', address: [] }]);
  await inTenant(`UPDATE contacts SET email = '' WHERE name = 'Large Buyer Ltd'`);
  assert.ok('number' in (await approve(await large('Large Buyer Ltd'), 'new@large.example')));
  assert.deepEqual(await contact(), [{ email: 'new@large.example', address: [] }]);
  assert.deepEqual(
    await inTenant(`SELECT action FROM events WHERE subject = (SELECT id FROM contacts WHERE name = 'Large Buyer Ltd') ORDER BY action`),
    [{ action: 'contact_added' }, { action: 'contact_changed' }],
  );

  await inTenant(`UPDATE contacts SET email = '' WHERE name = 'Large Buyer Ltd'`);
  assert.ok('number' in (await approve(await large('Large Buyer Ltd', '2000'), 'small@large.example')));
  assert.deepEqual(await contact(), [{ email: '', address: [] }]);
  const lines = ['1 Example Quay', 'Harbourtown'];
  assert.ok('number' in (await approveInvoice(server, null, tenant, { ...(await large('Large Buyer Ltd')), buyer: { email: '', addressLines: lines } }, context)));
  assert.deepEqual(await contact(), [{ email: '', address: lines }]);

  await server.withTenant(tenant, (client) => keepContact(client, tenant, { sourceId: 'large-1', changedAt: 1n, name: 'Sent Buyer Ltd', email: '', country: 'NZ', addressLines: [], taxNumber: '' }));
  const refused = (await approve(await large('Sent Buyer Ltd'), 'typed@large.example')) as Refused;
  assert.deepEqual([refused.refused[0]!.code, refused.refused[0]!.value], ['buyer_contact', 'from_sender']);
  assert.deepEqual(await inTenant(`SELECT email FROM contacts WHERE name = 'Sent Buyer Ltd'`), [{ email: '' }]);
});

test('a typed invoice paid from the bank and credited moves its GST, and a refund takes it out of the return', async () => {
  const context = { by: { operator: 'test' }, now, maxAgeDays: 4 };
  const [bank, bankAccount, upload] = [randomUUID(), randomUUID(), randomUUID()];
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ('${tenant}', '${bank}', '105', 'x', 'asset');
    INSERT INTO bank_accounts (tenant_id, id, account_id, label, currency, first_date, mapping)
    VALUES ('${tenant}', '${bankAccount}', '${bank}', 'x', 'NZD', '2026-04-01', '{}');
    INSERT INTO bank_uploads (tenant_id, id, bank_account_id, source, file_sha256)
    VALUES ('${tenant}', '${upload}', '${bankAccount}', 'file', sha256('typed'))`);
  const booked = (posting: string) => postingStore(server, tenant).settle(posting, { state: 'booked', entryId: randomUUID() });
  const approved = async (amount: string, taxCode: string, tax?: string) => {
    const id = randomUUID();
    const lines = [{ account: '210', amount, taxCode, ...(tax ? { tax } : { taxReason: 'exported_goods' }) }];
    await createInvoiceDraft(server, tenant, id, readInvoiceFields({ customer: 'Example Ltd', date: '2026-07-19', lines })!, context);
    const answer = await approveInvoice(server, null, tenant, { id, revision: 1 }, context);
    assert.ok('number' in answer, JSON.stringify(answer));
    const [sale] = await inTenant(`SELECT id FROM postings WHERE external_id = 'acc:inv/${id}/1'`);
    await booked(String(sale!.id));
    return id;
  };
  const money = async (document: string, amount: string) => {
    const moved = randomUUID();
    await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
      VALUES ('${tenant}', '${moved}', '${bankAccount}', '${upload}');
      INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency, description)
      VALUES ('${tenant}', '${moved}', '${bankAccount}', 1, '2026-07-19', ${amount.replace('.', '')}, 'NZD', 'x')`);
    const coded = await saveCoding(server, tenant, moved, [{ document, amount }], { ...context, maxAgeDays: 40 });
    assert.ok('id' in coded, JSON.stringify(coded));
    await booked(coded.id);
    return coded.id;
  };
  let notes = 0;
  const credit = async (document: string, gross: string) => {
    const note = { id: randomUUID(), number: `CN-PAID-${++notes}`, date: '2026-07-19', reason: 'Returned', lines: [{ line: 1, gross }] };
    assert.equal(await addCredit(server, tenant, 'invoice', document, note, context), 'saved');
  };
  const boxes = async () => {
    const preview = await taxReturnPreview(server, tenant, { periodEnd: '2026-07-31' }, now);
    assert.ok('boxes' in preview, JSON.stringify(preview));
    return ['5', '6', '8'].map((box) => BigInt(preview.boxes[box]!.amount));
  };
  let last = await boxes();
  const change = async () => {
    const [before, after] = [last, await boxes()];
    last = after;
    return after.map((amount, index) => amount - before[index]!);
  };

  const standard = await approved('23000', 'standard_sale', '3000');
  assert.deepEqual(await change(), [0n, 0n, 0n]);
  const part = await money(standard, '115.00');
  assert.deepEqual(await change(), [11500n, 0n, 1500n]);
  const detail = (await documentDetail(server, tenant, 'invoice', standard, () => true))!;
  assert.deepEqual([detail.paid.amount, detail.actions.includes('credit')], ['11500', true]);
  const next = randomUUID();
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    VALUES ('${tenant}', '${next}', '${bankAccount}', '${upload}');
    INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency, description)
    VALUES ('${tenant}', '${next}', '${bankAccount}', 1, '2026-07-19', 11500, 'NZD', 'x')`);
  const offered = await codingChoices(server, tenant, next);
  assert.ok(offered && !('refused' in offered));
  assert.deepEqual(offered.documents.filter(({ id }) => id === standard).map(({ outstanding }) => outstanding.amount), ['11500']);
  const entry = await inTenant(`SELECT a.code, l.side, l.amount::int FROM posting_lines l
    JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id WHERE l.posting_id = '${part}' ORDER BY a.code, l.side`);
  assert.deepEqual(entry.map(({ code, side, amount }) => `${side} ${code} ${amount}`), ['debit 105 11500', 'credit 610 11500', 'credit 820 1500', 'debit 830 1500']);
  await credit(standard, '11500');
  assert.deepEqual(await change(), [0n, 0n, 0n]);
  const pending = await inTenant(`SELECT sum(CASE l.side WHEN 'credit' THEN l.amount ELSE -l.amount END)::int AS left
    FROM posting_lines l JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
    WHERE a.code = '830' AND l.posting_id IN (SELECT id FROM postings WHERE id = '${part}' OR external_id = 'acc:inv/${standard}/1'
      UNION SELECT posting_id FROM credit_notes WHERE document_id = '${standard}')`);
  assert.deepEqual(pending, [{ left: 0 }]);

  const returned = await approved('23000', 'standard_sale', '3000');
  await credit(returned, '11500');
  await money(returned, '115.00');
  assert.deepEqual(await change(), [11500n, 0n, 1500n]);
  await credit(returned, '11500');
  assert.deepEqual(await change(), [0n, 0n, 0n]);
  await money(returned, '-115.00');
  assert.deepEqual(await change(), [-11500n, 0n, -1500n]);

  const early = await approved('50000', 'zero_sale');
  await credit(early, '20000');
  assert.deepEqual(await change(), [0n, 0n, 0n]);
  await money(early, '300.00');
  assert.deepEqual(await change(), [30000n, 30000n, 0n]);

  const abroad = await approved('40000', 'zero_sale');
  await money(abroad, '400.00');
  assert.deepEqual(await change(), [40000n, 40000n, 0n]);
  await credit(abroad, '15000');
  await money(abroad, '-150.00');
  assert.deepEqual(await change(), [-15000n, -15000n, 0n]);
  await credit(abroad, '25000');
  await money(abroad, '-250.00');
  assert.deepEqual(await change(), [-25000n, -25000n, 0n]);
  assert.deepEqual(
    await inTenant(`SELECT DISTINCT t.code, t.reason, sum(d.gross) OVER ()::int AS due, sum(d.tax) OVER ()::int AS tax
      FROM tax_rows t JOIN tax_dues d ON d.tenant_id = t.tenant_id AND d.tax_row_id = t.id WHERE t.document_id = '${abroad}'`),
    [{ code: 'zero_sale', reason: 'exported_goods', due: 0, tax: 0 }],
  );

  await inTenant(`INSERT INTO rates (tenant_id, operator, currency, rate_date, number, quoted, quote, source)
    VALUES ('${tenant}', 'test', 'USD', '2026-07-19', 1, 1.6, 'home_per_foreign', 'typed')`);
  const dollars = randomUUID();
  const lines = [{ account: '210', amount: '23000', taxCode: 'standard_sale', tax: '3000' }];
  await createInvoiceDraft(server, tenant, dollars, readInvoiceFields({ customer: 'Example Ltd', date: '2026-07-19', currency: 'USD', lines })!, context);
  const planned = await planInvoice(server, tenant, { id: dollars, revision: 1 }, context);
  assert.ok('number' in planned, JSON.stringify(planned));
  assert.deepEqual([planned.rate?.date, planned.total.currency, planned.tax[0]!.tax], ['2026-07-19', 'USD', { amount: '3000', currency: 'USD' }]);
  assert.deepEqual(planned.entry.map(({ amount }) => `${amount.amount} ${amount.currency}`), ['23000 USD', '23000 USD', '36800 NZD', '32000 NZD', '4800 NZD']);
  assert.deepEqual(planned.inBooks, { total: { amount: '36800', currency: 'NZD' }, tax: { amount: '4800', currency: 'NZD' } });
  assert.ok('number' in (await approveInvoice(server, null, tenant, { id: dollars, revision: 1 }, context)));
  const [sent] = await inTenant(`SELECT id FROM postings WHERE external_id = 'acc:inv/${dollars}/1'`);
  await booked(String(sent!.id));
  last = await boxes();
  const received = async (date: string) => {
    const moved = randomUUID();
    await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
      VALUES ('${tenant}', '${moved}', '${bankAccount}', '${upload}');
      INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency, description)
      VALUES ('${tenant}', '${moved}', '${bankAccount}', 1, '${date}', 20000, 'NZD', 'x')`);
    return saveCoding(server, tenant, moved, [{ document: dollars, amount: '200.00', settles: '115.00' }], { ...context, maxAgeDays: 40 });
  };
  const tooSoon = await received('2026-07-18');
  assert.ok('refused' in tooSoon && tooSoon.refused[0]!.message.includes('enter it again with 2026-07-18'), JSON.stringify(tooSoon));
  const half = await received('2026-07-19');
  assert.ok('id' in half, JSON.stringify(half));
  await booked(half.id);
  assert.deepEqual(await change(), [18400n, 0n, 2400n]);

  const paidFirst = randomUUID();
  const fields = readInvoiceFields({ customer: 'Example Ltd', date: '2026-07-25', moneyFrom: '2026-07-19', currency: 'USD', lines })!;
  const kept = await createInvoiceDraft(server, tenant, paidFirst, fields, context);
  assert.ok(kept && 'draft' in kept && kept.draft.moneyFrom === '2026-07-19', JSON.stringify(kept));
  const early19 = await planInvoice(server, tenant, { id: paidFirst, revision: 1 }, context);
  assert.ok('number' in early19 && early19.rate?.date === '2026-07-19', JSON.stringify(early19));
  assert.ok('number' in (await approveInvoice(server, null, tenant, { id: paidFirst, revision: 1 }, context)));
});
