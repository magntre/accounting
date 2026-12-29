import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { addBankAccount, bankAccounts } from '../../src/bank/accounts.ts';
import { saveCoding } from '../../src/bank/coding.ts';
import { importStatement, storedLines } from '../../src/bank/lines.ts';
import { planReversal, saveReversal } from '../../src/books/reversal.ts';
import { after, before, mock, test } from 'node:test';
import { newZealand } from '../../src/countries/nz/index.ts';
import type { Database } from '../../src/database/database.ts';
import { approveInvoice, planInvoice } from '../../src/documents/approve-invoice.ts';
import { approveDraft, planApproval } from '../../src/documents/approve.ts';
import { payOther, refundThroughGateway } from '../../src/documents/paid-other.ts';
import { createDraft, readFields } from '../../src/documents/drafts.ts';
import { addCredit, planCredit } from '../../src/documents/credits.ts';
import { planBadDebt, recoverDebt, writeOffDebt } from '../../src/documents/bad-debt.ts';
import { documentDetail } from '../../src/documents/pages.ts';
import { undoCredit } from '../../src/documents/credit-undo.ts';
import { changeInvoiceDraft, createInvoiceDraft, readInvoiceFields } from '../../src/documents/invoice-drafts.ts';
import { servedMethods } from '../../../../libs/platform-target/src/method-table.ts';
import type { DeliveryRequest } from '../../src/invoices/delivery.ts';
import { listHeld, releaseHeld } from '../../src/invoices/held.ts';
import { invoiceMethods, invoiceService } from '../../src/invoices/service.ts';
import { holdUnbookedSales } from '../../src/invoices/unbooked.ts';
import { bookBillAgain, bookInvoiceAgain, bookCreditAgain } from '../../src/menu/again.ts';
import { markExternal } from '../../src/tax/filing.ts';
import { returnAsItStands } from '../../src/tax/returns.ts';
import { lastTaxed, setTax } from '../../src/tax/settings.ts';
import { undoWriteOff, writeOffTax } from '../../src/tax/write-off.ts';
import { testDatabase } from '../made-up-books/books.ts';
import { saveOpening, planOpening } from '../../src/books/opening-balances.ts';
import { addItems } from '../../src/documents/add-items.ts';
import { openList } from '../../src/documents/open-items.ts';
import { patient } from '../../src/outbox/attempt.ts';
import { deliverPending } from '../../src/outbox/deliver.ts';
import { postingStore } from '../../src/outbox/store.ts';
import { taxAccountCheck } from '../../src/tax/account-check.ts';
import { memoryLedger } from '../memory-ledger.ts';

const tenant = randomUUID();
const context = { by: { operator: 'Olive' }, now: new Date('2026-12-01T00:00:00Z'), maxAgeDays: 4 };

let server: Database;
let drop: () => Promise<void>;
const rows = (text: string) => server.withTenant(tenant, async (client) => (await client.query(text)).rows);

before(async () => {
  ({ server, drop } = await testDatabase());
  mock.method(newZealand.tax, 'checkSettings', () => undefined);
  await rows(`INSERT INTO books VALUES ('${tenant}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`);
  await rows(`INSERT INTO accounts (tenant_id, id, code, name, type, role) SELECT '${tenant}', gen_random_uuid(), code, code, type, role
    FROM (VALUES ('100', 'asset', NULL), ('900', 'equity', NULL), ('200', 'income', NULL), ('400', 'expense', NULL), ('610', 'asset', 'receivable'), ('800', 'liability', 'payable'), ('820', 'liability', 'tax'), ('830', 'liability', 'tax_pending'))
      AS given (code, type, role)`);
  await rows(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ('${tenant}', '1900-01-01', 3)`);
  const given = { from: '2026-04-01', basis: 'invoice', filingMonths: '2', cycleEndMonth: '3' };
  assert.equal(await setTax(server, tenant, given, context), true);
});

after(async () => {
  mock.restoreAll();
  await drop();
});

test('on the invoice basis approving a bill or a typed invoice makes its GST due on its date', async () => {
  const id = randomUUID();
  const fields = readFields({
    supplier: 'Example Supplier',
    number: '1',
    date: '2026-10-26',
    currency: 'NZD',
    lines: [{ account: '400', amount: '11500', taxCode: 'standard_purchase', tax: '1500' }],
  })!;
  await createDraft(server, tenant, id, fields, context);
  const locked = { maxAgeDays: 4, lockedThrough: '2026-11-30' };
  const bill = await planApproval(server, tenant, { id, revision: 1, supplyInfo: 'held' }, locked);
  assert.ok('moved' in bill && bill.moved?.gst);
  assert.deepEqual(await approveDraft(server, null, tenant, { id, revision: 1, supplyInfo: 'held' }, context), { id });
  assert.deepEqual(await rows('SELECT due_date::text AS date, net::int, tax::int, gross::int FROM tax_dues'), [
    { date: '2026-10-26', net: 10000, tax: 1500, gross: 11500 },
  ]);
  assert.deepEqual(
    await rows(`SELECT a.role, l.side, l.amount::int FROM posting_lines l JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
      WHERE a.role LIKE 'tax%'`),
    [{ role: 'tax', side: 'debit', amount: 1500 }],
  );

  const typed = randomUUID();
  const sale = readInvoiceFields({ customer: 'Example Ltd', date: '2026-11-02', lines: [{ account: '200', amount: '23000', taxCode: 'standard_sale', tax: '3000' }] })!;
  await createInvoiceDraft(server, tenant, typed, sale, context);
  const shown = await planInvoice(server, tenant, { id: typed, revision: 1 }, locked);
  assert.ok('moved' in shown && shown.moved?.gst);
  assert.ok('id' in (await approveInvoice(server, null, tenant, { id: typed, revision: 1 }, context)));
  assert.deepEqual(await rows(`SELECT due_date::text AS date, tax::int FROM tax_dues WHERE due_date = '2026-11-02'`), [{ date: '2026-11-02', tax: 3000 }]);
});

test('money before the bill brings its GST in the return to the day it was paid, IR375 page 7, while that payment stands', async () => {
  const added = await addBankAccount(server, tenant, { code: '100', label: 'Bank', firstDate: '2026-04-01', mapping: { date: { column: 'Date', format: 'DD/MM/YYYY' }, amount: 'Amount', description: ['Payee'], skip: 0 } }, { operator: 'Olive' });
  assert.ok(!('refused' in added));
  const [account] = await bankAccounts(server, tenant, '100');
  const lines = [{ row: 1, date: '2026-10-10', amount: -5000n, description: 'deposit' }, { row: 2, date: '2026-10-15', amount: -2000n, description: 'more' }, { row: 3, date: '2026-09-10', amount: -1000n, description: 'first' }];
  const imported = await importStatement(server, tenant, account!, { file: Buffer.from('x'), lines, add: [], save: true, by: { operator: 'Olive' } });
  assert.ok(!('refused' in imported));
  const [bill] = await rows(`SELECT id FROM documents WHERE kind = 'bill' AND number = '1'`);
  const booked = () => rows(`UPDATE postings SET state = 'booked', entry_id = 'entry-' || id WHERE state = 'pending'`);
  const counted = async ({ unbooked } = { unbooked: false }) => {
    if (!unbooked) await booked();
    const worked = await returnAsItStands(server, tenant, '2026-11-30', context.now);
    assert.ok('preview' in worked);
    return worked.preview.current.filter(({ documentId }) => documentId === bill.id).map(({ date, tax }) => ({ date, tax: Number(tax) }));
  };
  const stored = await storedLines(server, tenant, account!.id);
  const pay = async (date: string, amount: string) => {
    const saved = await saveCoding(server, tenant, stored.find((line) => line.date === date)!.id, [{ document: bill.id, amount }], context);
    assert.ok('id' in saved, JSON.stringify(saved));
    return saved.key;
  };
  assert.deepEqual(await counted(), [{ date: '2026-10-26', tax: 1500 }]);
  const deposit = await pay('2026-10-10', '-50.00');
  assert.deepEqual(await counted({ unbooked: true }), [{ date: '2026-10-26', tax: 1500 }]);
  await pay('2026-10-15', '-20.00');
  assert.deepEqual(await counted(), [{ date: '2026-10-10', tax: 1500 }]);
  const original = await planReversal(server, tenant, deposit);
  assert.ok(!('refused' in original));
  const undone = await saveReversal(server, tenant, original);
  assert.equal(typeof undone, 'string', JSON.stringify(undone));
  assert.deepEqual(await counted(), [{ date: '2026-10-15', tax: 1500 }]);

  const [refund, match] = [randomUUID(), randomUUID()];
  await rows(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ('${tenant}', '${refund}', 'set_off', 'acc:refund/x', '2026-10-01')`);
  await rows(`INSERT INTO bank_matches (tenant_id, id, posting_id) VALUES ('${tenant}', '${match}', '${refund}')`);
  await rows(`INSERT INTO allocations (tenant_id, match_id, position, document_id, amount) VALUES ('${tenant}', '${match}', 1, '${bill.id}', -100)`);
  assert.deepEqual(await counted(), [{ date: '2026-10-15', tax: 1500 }]);
  const other = async (date: string) => {
    const paid = await payOther(server, null, tenant, bill.id, { id: randomUUID(), date, account: '900', amount: '2000' }, context);
    assert.ok(paid && 'id' in paid, JSON.stringify(paid));
    return counted();
  };
  assert.deepEqual(await other('2026-11-20'), [{ date: '2026-10-15', tax: 1500 }]);
  assert.deepEqual(await other('2026-10-05'), [{ date: '2026-10-05', tax: 1500 }]);
  for (const end of ['2026-05-31', '2026-07-31', '2026-09-30']) {
    const marked = await markExternal(server, tenant, end, context);
    assert.ok('taken' in marked, JSON.stringify(marked));
  }
  await pay('2026-09-10', '-10.00');
  await booked();
  const late = await returnAsItStands(server, tenant, '2026-11-30', context.now);
  assert.ok('preview' in late);
  assert.deepEqual(
    late.preview.late.flatMap(({ items }) => items).filter(({ due }) => due.documentId === bill.id).map(({ due }) => due.date),
    ['2026-09-10'],
  );
});

test('on the invoice basis a credit note moves its GST on the GST account only, and an invoice gives it back on its own date', async () => {
  await rows(`UPDATE postings SET state = 'booked', entry_id = 'entry-' || id WHERE state = 'pending'`);
  const documents = await rows(`SELECT id, kind FROM documents WHERE number IS DISTINCT FROM '' ORDER BY document_date`);
  const id = (kind: string) => documents.find((each) => each.kind === kind)!.id;
  const lines = [{ line: 1, gross: '2300' }];
  const shown = await planCredit(server, tenant, 'bill', id('bill'), { date: '2026-11-10', lines }, context);
  assert.ok(shown && 'entries' in shown, JSON.stringify(shown));
  assert.deepEqual(
    shown.entries.map(({ account, side, amount }) => [account.code, side, amount.amount]),
    [['800', 'debit', '2300'], ['400', 'credit', '2000'], ['820', 'credit', '300']],
  );
  const note = { id: randomUUID(), number: 'CN-1', date: '2026-11-10', reason: 'returned', lines };
  assert.equal(await addCredit(server, tenant, 'invoice', id('invoice'), note, context), 'saved');
  assert.deepEqual(
    await rows(`SELECT d.due_date::text AS date, d.net::int, d.tax::int, d.gross::int FROM tax_dues d JOIN postings p ON p.id = d.posting_id WHERE p.kind = 'credit'`),
    [{ date: '2026-11-10', net: -2000, tax: -300, gross: -2300 }],
  );
  assert.deepEqual(
    await rows(`SELECT a.code, l.side, l.amount::int FROM posting_lines l JOIN accounts a ON a.id = l.account_id
      JOIN postings p ON p.id = l.posting_id WHERE p.kind = 'credit' ORDER BY l.position`),
    [{ code: '200', side: 'debit', amount: 2000 }, { code: '820', side: 'debit', amount: 300 }, { code: '610', side: 'credit', amount: 2300 }],
  );
  assert.equal(await addCredit(server, tenant, 'bill', id('bill'), { ...note, id: randomUUID() }, context), 'saved');
  assert.deepEqual(
    await rows(`SELECT d.kind, d.tax::int FROM tax_dues d JOIN credit_notes c ON c.posting_id = d.posting_id
      JOIN documents o ON o.id = c.document_id WHERE o.kind = 'bill'`),
    [{ kind: 'adjustment', tax: 300 }],
  );
});

const nzd = (amount: string) => ({ amount, currency: 'NZD' });

async function send(id: string, date: string, paid: string | undefined, description = 'Consulting', of = tenant) {
  const request: DeliveryRequest = {
    contact: { source_id: 'c1', changed_at: '2026-10-01T00:00:00Z', name: 'Example Ltd', email: '', country: 'NZ', address_lines: [], tax_number: '' },
    invoice: {
      id, number: id, billing_date: date, total: nzd('11500'), tax_total: nzd('1500'), closed: false,
      lines: [{ description, net: nzd('10000'), tax: nzd('1500'), treatment: 'TAX_TREATMENT_UNSPECIFIED', zero_rating_ground: '' }],
    },
    payments: paid ? [{ id: `${id}-paid`, gateway: 'card', date: paid, amount: nzd('11500'), applied_amount: null, fee: null }] : [],
    credit_notes: [], applied_credits: [], refunds: [], sent_at: `${date}T00:00:00Z`,
  };
  const receive = servedMethods([invoiceService(server, () => {}, 4, () => context.now)], invoiceMethods)[1]!.handler;
  const answer = (await receive(request, { tenant: of, sub: 'billing' } as never, () => {})) as { outcome: string; held_reason?: string };
  return answer.held_reason || answer.outcome.replace('INVOICE_OUTCOME_', '');
}

test('an invoice the billing system sends counts once, on the earlier of its date and its payment, however it is booked again', async () => {
  await rows(`INSERT INTO accounts (tenant_id, id, code, name, type, role) SELECT '${tenant}', gen_random_uuid(), code, code, type, role
    FROM (VALUES ('201', 'income', 'sales'), ('620', 'asset', 'gateway_clearing')) AS given (code, type, role)`);
  await rows(`INSERT INTO gateways (tenant_id, gateway, currency, account_id, set_by, set_at)
    SELECT tenant_id, 'card', 'NZD', id, 'test', now() FROM accounts WHERE code = '620'`);
  const counted = async (number: string) => {
    await rows(`UPDATE postings SET state = 'booked', entry_id = 'entry-' || id WHERE state = 'pending'`);
    const worked = await returnAsItStands(server, tenant, '2026-11-30', context.now);
    assert.ok('preview' in worked);
    return worked.preview.current.filter((due) => due.number === number).map(({ date, tax }) => [date, Number(tax)]);
  };
  const gstLines = (number: string) => rows(`SELECT p.kind, l.side, l.amount::int FROM documents d
    JOIN sent_invoices v ON v.tenant_id = d.tenant_id AND v.source_id = d.source_id
    JOIN postings p ON (p.external_id = v.sale_key AND p.state <> 'refused') OR p.id IN (SELECT posting_id FROM invoice_payments i WHERE i.document_id = d.id)
    JOIN posting_lines l ON l.posting_id = p.id JOIN accounts a ON a.id = l.account_id
    WHERE d.number = '${number}' AND a.role LIKE 'tax%'`);

  assert.equal(await send('S-1', '2026-11-03', '2026-11-03'), 'ACCEPTED');
  assert.deepEqual(await gstLines('S-1'), [{ kind: 'invoice', side: 'credit', amount: 1500 }]);
  assert.deepEqual(await counted('S-1'), [['2026-11-03', 1500]]);
  assert.equal(await send('S-1', '2026-11-03', '2026-11-03', 'Changed'), 'CHANGED');
  assert.deepEqual(await counted('S-1'), [['2026-11-03', 1500]]);

  assert.equal(await send('S-2', '2026-11-05', '2026-10-28'), 'ACCEPTED');
  assert.deepEqual(await counted('S-2'), [['2026-10-28', 1500]]);
  const [{ key }] = await rows(`SELECT external_id AS key FROM postings p JOIN invoice_payments i ON i.posting_id = p.id
    JOIN documents d ON d.id = i.document_id WHERE d.number = 'S-2'`);
  const early = await planReversal(server, tenant, key);
  assert.ok(!('refused' in early), JSON.stringify(early));
  assert.equal(typeof (await saveReversal(server, tenant, early)), 'string');
  assert.deepEqual(await counted('S-2'), [['2026-11-05', 1500]]);

  assert.equal(await send('S-3', '2026-11-06', undefined), 'ACCEPTED');
  await rows(`UPDATE postings SET state = 'refused', refusal = 'NO_ACCOUNT' WHERE state = 'pending' AND kind = 'invoice'`);
  assert.deepEqual(await counted('S-3'), []);
  await holdUnbookedSales(server, tenant);
  const held = (await listHeld(server, tenant)).invoices.find(({ invoiceId }) => invoiceId === 'S-3')!;
  const released = await releaseHeld(server, tenant, 'S-3', held.content, 'fixed', { by: 'test', now: context.now }, 4);
  assert.ok(!('refused' in released), JSON.stringify(released));
  assert.deepEqual(await counted('S-3'), [['2026-11-06', 1500]]);
  assert.equal(await send('S-3', '2026-11-06', '2026-11-07'), 'ACCEPTED');
  assert.deepEqual(await gstLines('S-3'), [{ kind: 'invoice', side: 'credit', amount: 1500 }]);
  assert.deepEqual(await counted('S-3'), [['2026-11-06', 1500]]);

  const typed = randomUUID();
  const sale = readInvoiceFields({ customer: 'Example Ltd', date: '2026-11-08', lines: [{ account: '200', amount: '11500', taxCode: 'standard_sale', tax: '1500' }] })!;
  await createInvoiceDraft(server, tenant, typed, sale, context);
  assert.ok('id' in (await approveInvoice(server, null, tenant, { id: typed, revision: 1 }, context)));
  const [{ posting }] = await rows(`UPDATE postings SET state = 'refused', refusal = 'NO_ACCOUNT' WHERE state = 'pending' AND kind = 'invoice' RETURNING id AS posting`);
  const [{ number }] = await rows(`SELECT number FROM documents WHERE id = '${typed}'`);
  const user = randomUUID();
  await rows(`INSERT INTO users (tenant_id, id, name) VALUES ('${tenant}', '${user}', 'Robin')`);
  assert.equal(await bookInvoiceAgain(server, { tenant, posting, user, now: context.now, late: {} }), 'booked');
  assert.deepEqual(await counted(number), [['2026-11-08', 1500]]);

  const id = randomUUID();
  const bill = readFields({ supplier: 'Example Supplier', number: '2', date: '2026-11-09', currency: 'NZD', lines: [{ account: '400', amount: '34500', taxCode: 'standard_purchase', tax: '4500' }] })!;
  await createDraft(server, tenant, id, bill, context);
  assert.deepEqual(await approveDraft(server, null, tenant, { id, revision: 1, supplyInfo: 'held' }, context), { id });
  const [refusedBill] = await rows(`UPDATE postings SET state = 'refused', refusal = 'NO_ACCOUNT' WHERE state = 'pending' AND kind = 'bill' RETURNING id AS posting`);
  assert.equal(await bookBillAgain(server, { tenant, posting: refusedBill.posting, user, now: context.now, late: {} }), 'booked');
  assert.deepEqual(await counted('2'), [['2026-11-09', 4500]]);
  const back = { id: randomUUID(), number: 'CN-4', date: '2026-11-12', reason: 'returned', lines: [{ line: 1, gross: '34500' }] };
  assert.equal(await addCredit(server, tenant, 'bill', id, back, context), 'saved');
  assert.deepEqual(
    await rows(`SELECT d.kind, d.tax::int FROM tax_dues d JOIN credit_notes c ON c.posting_id = d.posting_id WHERE c.document_id = '${id}'`),
    [{ kind: 'adjustment', tax: 4500 }],
  );

  const credit = { id: randomUUID(), number: 'CN-2', date: '2026-11-12', reason: 'returned', lines: [{ line: 1, gross: '11500' }] };
  for (const [of, note] of [['S-3', { ...credit, id: randomUUID(), number: 'CN-3' }], [number, credit]] as const) {
    const [{ id: document }] = await rows(`SELECT id FROM documents WHERE number = '${of}'`);
    assert.equal(await addCredit(server, tenant, 'invoice', document, note, context), 'saved');
    assert.deepEqual((await counted(of)).map(([, tax]) => tax), [1500, -1500]);
    assert.deepEqual(
      await rows(`SELECT d.tax::int FROM tax_dues d JOIN credit_notes c ON c.posting_id = d.posting_id WHERE c.document_id = '${document}'`),
      [{ tax: -1500 }],
    );
  }

  const [{ id: paidBack }] = await rows(`SELECT id FROM documents WHERE number = 'S-1'`);
  assert.equal(await addCredit(server, tenant, 'invoice', paidBack, { ...credit, id: randomUUID(), number: 'CN-5' }, context), 'saved');
  const refund = { id: randomUUID(), date: '2026-11-20', account: '620', amount: '11500' };
  assert.deepEqual(await refundThroughGateway(server, null, tenant, paidBack, refund, context), { id: refund.id });
  assert.deepEqual((await counted('S-1')).map(([, tax]) => tax), [1500, -1500]);
  assert.deepEqual(await rows(`SELECT FROM tax_dues d JOIN postings p ON p.id = d.posting_id WHERE p.kind = 'refund'`), []);
});

test('opening items on the invoice basis had their GST returned in the old books, and the account check ties to the cent over a year', async () => {
  const other = randomUUID();
  const ofTheFirst = () => rows('SELECT tax::int FROM tax_dues ORDER BY tax');
  const untouched = await ofTheFirst();
  const run = (text: string) => server.withTenant(other, async (client) => (await client.query(text)).rows);
  await run(`INSERT INTO books VALUES ('${other}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`);
  await run(`INSERT INTO accounts (tenant_id, id, code, name, type, role) SELECT '${other}', gen_random_uuid(), code, code, type, role
    FROM (VALUES ('100', 'asset', NULL), ('900', 'equity', 'opening_balances'), ('200', 'income', 'sales'), ('400', 'expense', NULL), ('610', 'asset', 'receivable'), ('800', 'liability', 'payable'), ('820', 'liability', 'tax'), ('620', 'asset', 'gateway_clearing'))
      AS given (code, type, role)`);
  await run(`INSERT INTO gateways (tenant_id, gateway, currency, account_id, set_by, set_at)
    SELECT tenant_id, 'card', 'NZD', id, 'test', now() FROM accounts WHERE code = '620'`);
  await run(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ('${other}', '1900-01-01', 3)`);
  const later = randomUUID();
  assert.equal(await setTax(server, other, { from: '2025-04-01', basis: 'invoice', filingMonths: '2', cycleEndMonth: '3' }, context), true);
  const balances = Buffer.from('code,debit,credit\n610,230.00,\n800,,115.00\n820,,15.00\n900,,100.00');
  const opening = await planOpening(server, other, { date: '2026-03-31', bytes: balances, now: context.now });
  assert.ok(!('refused' in opening));
  assert.equal(typeof (await saveOpening(server, other, opening, { operator: 'Olive' })), 'string');
  const items = Buffer.from(`kind,number,party,date,account,code,gross,tax,supply_info
invoice,OLD-1,Example Ltd,2026-03-31,200,standard_sale,230.00,30.00,
bill,OLD-2,Example Supplier,2026-03-05,400,standard_purchase,115.00,15.00,held`);
  const user = randomUUID();
  await run(`INSERT INTO users (tenant_id, id, name) VALUES ('${other}', '${user}', 'Sam')`);
  const added = await addItems(server, other, { bytes: items, dryRun: false, user, now: context.now });
  assert.ok('added' in added && added.added === 2 && !added.gstDiffers && !added.gstToMove, JSON.stringify(added));

  const listed = await openList(server, other);
  assert.ok(!('refused' in listed));
  assert.equal(listed.compared?.totals.taxPending, 0n);

  const bank = await addBankAccount(server, other, { code: '100', label: 'Bank', firstDate: '2026-04-01', mapping: { date: { column: 'Date', format: 'DD/MM/YYYY' }, amount: 'Amount', description: ['Payee'], skip: 0 } }, { operator: 'Olive' });
  assert.ok(!('refused' in bank), JSON.stringify(bank));
  const [account] = await bankAccounts(server, other, '100');
  const lines = [{ row: 1, date: '2026-04-10', amount: 11500n, description: 'part' }, { row: 2, date: '2026-04-11', amount: -5750n, description: 'half' }];
  assert.ok(!('refused' in (await importStatement(server, other, account!, { file: Buffer.from('y'), lines, add: [], save: true, by: { operator: 'Olive' } }))));
  const documentId = async (number: string) => (await run(`SELECT id FROM documents WHERE number = '${number}'`))[0].id as string;
  const [sold, bought] = [await documentId('OLD-1'), await documentId('OLD-2')];
  const who = { by: { operator: 'Olive' }, now: context.now, maxAgeDays: 4 };
  for (const [line, document, amount] of [[0, sold, '115.00'], [1, bought, '-57.50']] as const) {
    const stored = await storedLines(server, other, account!.id);
    const paid = stored.find(({ description }) => description === lines[line]!.description)!;
    const saved = await saveCoding(server, other, paid.id, [{ document, amount }], who);
    assert.ok('id' in saved, JSON.stringify(saved));
  }
  assert.deepEqual(await run('SELECT tax::int FROM tax_dues'), []);
  const ledger = memoryLedger();
  const book = async () => {
    const delivery = { tenant: other, store: postingStore(server, other), ledger: () => ({ ...ledger, getEntry: async () => assert.fail('nothing is read back') }), clock: patient };
    for (let sent = await deliverPending(delivery); sent.length; sent = await deliverPending(delivery)) {
      assert.ok(sent.every(({ state }) => state === 'booked'), JSON.stringify(sent));
    }
  };
  const note = { id: randomUUID(), number: 'CN-1', date: '2026-05-01', reason: 'returned', lines: [{ line: 1, gross: '2300' }] };
  assert.equal(await addCredit(server, other, 'invoice', sold, note, context), 'saved');
  assert.equal(await addCredit(server, other, 'bill', bought, { ...note, id: randomUUID(), number: 'CN-2' }, context), 'saved');
  assert.deepEqual(await run('SELECT tax::int FROM tax_dues ORDER BY tax'), [{ tax: -300 }, { tax: 300 }]);
  await book();
  assert.equal(await addCredit(server, other, 'invoice', sold, { ...note, id: randomUUID(), number: 'CN-3', lines: [{ line: 1, gross: '9200' }] }, context), 'saved');
  assert.equal(await addCredit(server, other, 'bill', bought, { ...note, id: randomUUID(), number: 'CN-4' }, context), 'saved');
  assert.deepEqual(await run('SELECT tax::int FROM tax_dues ORDER BY tax'), [{ tax: -1200 }, { tax: -300 }, { tax: 300 }, { tax: 300 }]);
  await book();
  assert.equal(await addCredit(server, other, 'bill', bought, { ...note, id: randomUUID(), number: 'CN-5', lines: [{ line: 1, gross: '6900' }] }, context), 'saved');
  assert.deepEqual(await run(`SELECT sum(d.tax)::int AS tax FROM tax_dues d JOIN tax_rows t ON t.id = d.tax_row_id WHERE t.document_id = '${bought}'`), [{ tax: 1500 }]);

  for (const [index, date] of ['2026-06-15', '2026-09-30', '2027-02-28'].entries()) {
    const id = randomUUID();
    const sale = readInvoiceFields({ customer: 'Example Ltd', date, lines: [{ account: '200', amount: '10001', taxCode: 'standard_sale', tax: '1305' }] })!;
    await createInvoiceDraft(server, other, id, sale, context);
    assert.ok('id' in (await approveInvoice(server, null, other, { id, revision: 1 }, context)), `invoice ${index}`);
  }
  const bill = readFields({ supplier: 'Example Supplier', number: 'NEW-1', date: '2026-07-20', currency: 'NZD', lines: [{ account: '400', amount: '23000', taxCode: 'standard_purchase', tax: '3000' }] })!;
  await createDraft(server, other, later, bill, context);
  assert.deepEqual(await approveDraft(server, null, other, { id: later, revision: 1, supplyInfo: 'held' }, context), { id: later });
  assert.equal(await send('OLD-9', '2026-03-10', undefined, 'Consulting', other), 'BEFORE_OPENING_UNMATCHED');
  const held = (await listHeld(server, other)).invoices.find(({ invoiceId }) => invoiceId === 'OLD-9')!;
  const released = await releaseHeld(server, other, 'OLD-9', held.content, 'not entered', { by: 'test', now: context.now }, 4, { bookOn: '2026-04-01' });
  assert.ok('outcome' in released && released.outcome === 'ACCEPTED', JSON.stringify(released));
  assert.deepEqual(await run(`SELECT d.tax::int FROM tax_dues d JOIN tax_rows t ON t.id = d.tax_row_id JOIN documents c ON c.id = t.document_id WHERE c.number = 'OLD-9'`), []);

  await book();
  const found = await taxAccountCheck(server, ledger, other, '2027-03-31');
  assert.ok(!('refused' in found), JSON.stringify(found));
  assert.deepEqual(
    [found.opening.amount, found.dues.amount, found.balance.amount, found.coded.amount, found.others, found.movements, found.pending],
    ['1500', '915', '2415', '0', [], [], null],
  );
  assert.deepEqual(await ofTheFirst(), untouched);
  const [{ key }] = await run(`SELECT external_id AS key FROM postings WHERE kind = 'opening'`);
  const original = await planReversal(server, other, key);
  assert.ok(!('refused' in original), JSON.stringify(original));
  assert.equal(typeof (await saveReversal(server, other, original)), 'string');
  await book();
  const undone = await taxAccountCheck(server, ledger, other, '2027-03-31');
  assert.ok(!('refused' in undone) && undone.pending === null, JSON.stringify(undone));

  const early = randomUUID();
  await createDraft(server, other, early, readFields({ supplier: 'Example Supplier', number: 'EARLY-1', date: '2026-03-20', currency: 'NZD', lines: [{ account: '400', amount: '34500', taxCode: 'standard_purchase', tax: '4500' }] })!, context);
  assert.deepEqual(await approveDraft(server, null, other, { id: early, revision: 1, supplyInfo: 'held' }, context), { id: early });
  await book();
  assert.equal(await addCredit(server, other, 'bill', early, { ...note, id: randomUUID(), number: 'CN-6' }, context), 'saved');
  assert.deepEqual(await run(`SELECT d.tax::int FROM tax_dues d JOIN tax_rows t ON t.id = d.tax_row_id WHERE t.document_id = '${early}' ORDER BY d.tax`), [{ tax: 300 }, { tax: 4500 }]);
});

test('a bad debt written off is claimed in box 13 and leaves the sales alone, and undoing it gives it back, IR375 page 36', async () => {
  const id = randomUUID();
  const sale = readInvoiceFields({ customer: 'Chris', date: '2026-10-26', lines: [{ account: '200', amount: '11500', taxCode: 'standard_sale', tax: '1500' }] })!;
  await createInvoiceDraft(server, tenant, id, sale, context);
  assert.ok('id' in (await approveInvoice(server, null, tenant, { id, revision: 1 }, context)));
  const booked = () => rows(`UPDATE postings SET state = 'booked', entry_id = 'entry-' || id WHERE state = 'pending'`);
  const boxes = async (shown = ['5', '13']) => {
    await booked();
    const worked = await returnAsItStands(server, tenant, '2026-11-30', context.now);
    assert.ok('preview' in worked && 'boxes' in worked.preview.figures);
    return shown.map((box) => BigInt(worked.preview.figures.boxes[box as '5']));
  };
  const before = await boxes();
  const account = '400';
  const asked = { id: randomUUID(), date: '2026-11-30', amount: 11500n, account, reason: 'gave up hope of payment' };
  const unwritten = async (fields: Partial<typeof asked>, when = {}) => {
    const done = await writeOffDebt(server, tenant, id, { ...asked, ...fields }, { ...context, ...when });
    return typeof done === 'object' && done.refused[0].code;
  };
  assert.equal(await unwritten({ account: '200' }), 'write_off_account');
  await rows(`UPDATE accounts SET stopped_at = now() WHERE code = '400'`);
  assert.equal(await unwritten({}), 'write_off_account');
  await rows(`UPDATE accounts SET stopped_at = NULL WHERE code = '400'`);
  assert.equal(await unwritten({}, { lockedThrough: '2026-11-30' }), 'period_locked');
  const preview = async (when = {}) => {
    const plan = await planBadDebt(server, tenant, id, { date: asked.date, account }, { ...context, ...when });
    assert.ok(plan && !('refused' in plan));
    return [plan.gstClaimed.amount, plan.moved?.bookedOn];
  };
  assert.deepEqual(await preview(), ['1500', undefined]);
  assert.deepEqual(await preview({ lockedThrough: '2026-11-30' }), ['1500', '2026-12-01']);
  assert.equal((await documentDetail(server, tenant, 'invoice', id, () => false))!.actions.includes('write_off_debt'), false);
  assert.equal((await documentDetail(server, tenant, 'invoice', id, () => true))!.actions.includes('write_off_debt'), true);
  assert.equal(await writeOffDebt(server, tenant, id, asked, context), 'saved');
  assert.equal(await writeOffDebt(server, tenant, id, asked, context), 'unchanged');
  const refusal = async (fields: Partial<typeof asked>, when = {}, of = tenant) => {
    const done = await writeOffDebt(server, of, id, { ...asked, ...fields }, { ...context, ...when });
    return typeof done === 'object' ? done.refused[0].code : done;
  };
  assert.equal(await refusal({ amount: 100n }), 'write_off_exists');
  assert.equal(await refusal({ reason: 'other' }), 'write_off_exists');
  assert.equal(await refusal({ account: '200' }), 'write_off_exists');
  assert.equal(await refusal({}, {}, randomUUID()), undefined);
  assert.deepEqual(
    await rows(`SELECT a.code, l.side, l.amount::int FROM posting_lines l JOIN accounts a ON a.id = l.account_id
      JOIN credit_notes c ON c.posting_id = l.posting_id WHERE c.id = '${asked.id}' ORDER BY l.position`),
    [{ code: '400', side: 'debit', amount: 10000 }, { code: '820', side: 'debit', amount: 1500 }, { code: '610', side: 'credit', amount: 11500 }],
  );
  const { history } = (await documentDetail(server, tenant, 'invoice', id, () => true))!;
  assert.deepEqual(history.filter(({ what }) => what === 'debt_written_off').map(({ by, amount }) => [by, amount!.amount]), [['Olive', '11500']]);
  const [{ posting }] = await rows(`UPDATE postings SET state = 'refused', refusal = 'NO_ACCOUNT'
    WHERE id = (SELECT posting_id FROM credit_notes WHERE id = '${asked.id}') RETURNING id AS posting`);
  const user = randomUUID();
  await rows(`INSERT INTO users (tenant_id, id, name) VALUES ('${tenant}', '${user}', 'Kit')`);
  assert.equal(await bookCreditAgain(server, 'invoice', { tenant, posting, user, now: context.now, late: {} }), 'booked');
  const [{ again }] = await rows(`SELECT id AS again FROM credit_notes WHERE document_id = '${id}' AND id <> '${asked.id}'`);
  const early = await recoverDebt(server, tenant, id, { id: randomUUID(), writeOff: again, date: '2026-11-30', amount: 1n }, context);
  assert.ok(typeof early === 'object' && 'refused' in early);
  assert.equal(early.refused[0].code, 'not_booked');
  assert.deepEqual(await boxes(), [before[0], before[1]! + 1500n]);
  assert.equal(await refusal({ id: randomUUID() }), 'write_off_amount');
  const [{ sold }] = await rows(`SELECT p.external_id AS sold FROM postings p JOIN tax_dues d ON d.posting_id = p.id
    JOIN tax_rows r ON r.id = d.tax_row_id WHERE r.document_id = '${id}' AND p.kind <> 'credit' LIMIT 1`);
  const undo = await planReversal(server, tenant, sold);
  const done = 'refused' in undo ? undo : await saveReversal(server, tenant, undo);
  assert.ok(typeof done === 'object' && 'refused' in done);
  assert.equal(done.refused[0].message, 'undo the bad debt write-off first: it changed the GST of this');
  const back = { id: randomUUID(), writeOff: again as string, date: '2026-11-30', amount: 5750n };
  const recovering = async (fields: Partial<typeof back> = {}) => {
    const done = await recoverDebt(server, tenant, id, { ...back, ...fields }, context);
    return typeof done === 'object' ? done.refused[0].code : done;
  };
  const [nineBefore] = await boxes(['9']);
  assert.equal(await recovering({ writeOff: asked.id }), undefined);
  assert.equal(await recovering(), 'saved');
  assert.equal(await recovering(), 'unchanged');
  assert.equal(await recovering({ amount: 1n }), 'recovery_exists');
  assert.equal(await recovering({ id: randomUUID(), amount: 5751n }), 'recovery_amount');
  const [{ nine }] = await rows(`SELECT sum(d.tax)::int AS nine FROM tax_dues d JOIN credit_notes c ON c.posting_id = d.posting_id WHERE c.id = '${back.id}'`);
  assert.equal(nine, 750);
  const [{ lost }] = await rows(`UPDATE postings SET state = 'refused', refusal = 'NO_ACCOUNT'
    WHERE id = (SELECT posting_id FROM credit_notes WHERE id = '${back.id}') RETURNING id AS lost`);
  assert.equal(await bookCreditAgain(server, 'invoice', { tenant, posting: lost, user, now: context.now, late: {} }), 'booked');
  const [{ restored }] = await rows(`SELECT id AS restored FROM credit_notes WHERE recovers = '${again}' AND id <> '${back.id}'`);
  assert.deepEqual(await boxes(['13', '9']), [before[1]! + 1500n, nineBefore! + 750n]);
  const held = await undoCredit(server, null, tenant, 'invoice', { document: id, credit: again }, context);
  assert.ok(held && 'refused' in held);
  assert.equal(held.refused[0].message, 'undo the bad debt recovery first: it was recorded after this one');
  assert.deepEqual(await undoCredit(server, null, tenant, 'invoice', { document: id, credit: restored }, context), { id: restored });
  await booked();
  assert.deepEqual(await undoCredit(server, null, tenant, 'invoice', { document: id, credit: again }, context), { id: again });
  assert.deepEqual(await boxes(), before);
  assert.deepEqual(
    await rows(`SELECT DISTINCT r.due_date = o.due_date AS kept FROM credit_notes c
      JOIN postings p ON p.reverses_posting_id = c.posting_id JOIN tax_dues r ON r.posting_id = p.id
      JOIN tax_dues o ON o.posting_id = c.posting_id AND o.tax_row_id = r.tax_row_id WHERE c.id = '${again}'`),
    [{ kept: true }],
  );
  await booked();
  const after = (await documentDetail(server, tenant, 'invoice', id, () => true))!.history;
  assert.deepEqual(
    after.filter(({ what }) => what.startsWith('debt_') || what.startsWith('credit')).map(({ what, amount }) => [what, amount!.amount]),
    [['debt_written_off', '11500'], ['debt_recovered', '5750'], ['debt_recovery_undone', '5750'], ['debt_write_off_undone', '11500']],
  );
});

test('every live tax due holds its day, whatever made it, until it is undone', async () => {
  const later = { ...context, now: new Date('2028-09-01T00:00:00Z') };
  const reached = () => server.withTenant(tenant, (client) => lastTaxed(client, tenant));
  const booked = () => rows(`UPDATE postings SET state = 'booked', entry_id = 'entry-' || id WHERE state = 'pending'`);
  const reverse = async (document: string) => {
    const [{ key }] = await rows(`SELECT p.external_id AS key FROM postings p JOIN tax_dues d ON d.posting_id = p.id
      JOIN tax_rows r ON r.id = d.tax_row_id WHERE r.document_id = '${document}' AND p.kind NOT IN ('credit', 'reversal') LIMIT 1`);
    const original = await planReversal(server, tenant, key);
    assert.ok(!('refused' in original), JSON.stringify(original));
    assert.equal(typeof (await saveReversal(server, tenant, original)), 'string');
  };
  const earlier = await reached();
  assert.ok(earlier! < '2028-02-01');

  const bill = randomUUID();
  const fields = readFields({ supplier: 'Held Day Ltd', number: 'HELD-DAY', date: '2028-02-01', currency: 'NZD', lines: [{ account: '400', amount: '11500', taxCode: 'standard_purchase', tax: '1500' }] })!;
  await createDraft(server, tenant, bill, fields, later);
  assert.deepEqual(await approveDraft(server, null, tenant, { id: bill, revision: 1, supplyInfo: 'not_held' }, later), { id: bill });
  await booked();
  assert.equal(await reached(), '2028-02-01');
  const [{ due }] = await rows(`SELECT d.id AS due FROM tax_dues d JOIN tax_rows r ON r.id = d.tax_row_id WHERE r.document_id = '${bill}'`);
  const off = { id: randomUUID(), due, reason: 'No invoice' };
  assert.deepEqual(await writeOffTax(server, null, tenant, bill, off, later), { id: off.id });
  await booked();
  assert.equal(await reached(), '2028-02-01');
  assert.deepEqual(await undoWriteOff(server, null, tenant, { document: bill, writeOff: off.id }, later), { id: off.id });
  await booked();
  assert.equal(await reached(), '2028-02-01');

  const sale = randomUUID();
  const typed = readInvoiceFields({ customer: 'Example Ltd', date: '2028-05-01', lines: [{ account: '200', amount: '11500', taxCode: 'standard_sale', tax: '1500' }] })!;
  await createInvoiceDraft(server, tenant, sale, typed, later);
  assert.ok('id' in (await approveInvoice(server, null, tenant, { id: sale, revision: 1 }, later)));
  await booked();
  assert.equal(await reached(), '2028-05-01');
  const account = '400';
  const debt = { id: randomUUID(), date: '2028-07-01', amount: 11500n, account, reason: 'gave up hope of payment' };
  assert.equal(await writeOffDebt(server, tenant, sale, debt, later), 'saved');
  await booked();
  assert.equal(await reached(), '2028-07-01');
  assert.deepEqual(await undoCredit(server, null, tenant, 'invoice', { document: sale, credit: debt.id }, later), { id: debt.id });
  assert.equal(await reached(), '2028-07-01');
  await booked();
  assert.equal(await reached(), '2028-05-01');

  await reverse(sale);
  await booked();
  assert.equal(await reached(), '2028-02-01');
  await reverse(bill);
  await booked();
  assert.equal(await reached(), earlier);
});

test('an invoice in US dollars with money received first makes its GST due on that day, at that day’s rate', async () => {
  await rows(`INSERT INTO accounts (tenant_id, id, code, name, type, role) SELECT '${tenant}', gen_random_uuid(), code, code, type, role
    FROM (VALUES ('630', 'asset', 'fx_clearing'), ('498', 'expense', 'fx_result')) AS given (code, type, role)`);
  await rows(`INSERT INTO rates (tenant_id, operator, currency, rate_date, number, quoted, quote, source)
    VALUES ('${tenant}', 'Olive', 'USD', '2028-07-19', 1, 1.6, 'home_per_foreign', 'typed')`);
  const id = randomUUID();
  const lines = [{ account: '200', amount: '23000', taxCode: 'standard_sale', tax: '3000' }];
  const sale = readInvoiceFields({ customer: 'Example Ltd', date: '2028-08-05', moneyFrom: '2028-07-19', currency: 'USD', lines })!;
  const later = { ...context, now: new Date('2028-09-01T00:00:00Z') };
  await createInvoiceDraft(server, tenant, id, { ...sale, moneyFrom: '2028-07-18' }, later);
  const other = await createInvoiceDraft(server, tenant, id, sale, later);
  assert.ok('refused' in other, JSON.stringify(other));
  const changed = await changeInvoiceDraft(server, tenant, id, 1, sale, later);
  assert.ok('draft' in changed && changed.draft.moneyFrom === '2028-07-19', JSON.stringify(changed));
  const locked = await planInvoice(server, tenant, { id, revision: 2 }, { maxAgeDays: 4, lockedThrough: '2028-08-31' });
  assert.ok('moved' in locked && locked.moved?.gst?.periodEnd === '2028-07-31', JSON.stringify(locked));
  assert.ok('id' in (await approveInvoice(server, null, tenant, { id, revision: 2 }, later)));
  assert.deepEqual(
    await rows(`SELECT DISTINCT d.due_date::text AS date, d.home_tax::int AS tax FROM tax_dues d
      JOIN tax_rows t ON t.tenant_id = d.tenant_id AND t.id = d.tax_row_id WHERE t.document_id = '${id}'`),
    [{ date: '2028-07-19', tax: 4800 }],
  );

  await rows(`INSERT INTO rates (tenant_id, operator, currency, rate_date, number, quoted, quote, source)
    VALUES ('${tenant}', 'Olive', 'USD', '2029-03-20', 1, 1.6, 'home_per_foreign', 'typed')`);
  const across = randomUUID();
  await createInvoiceDraft(server, tenant, across, { ...sale, date: '2029-04-05', moneyFrom: '2029-03-20' }, later);
  const plan = await planInvoice(server, tenant, { id: across, revision: 1 }, { maxAgeDays: 4, lockedThrough: '2029-04-30' });
  assert.ok('moved' in plan && plan.moved, JSON.stringify(plan));
  assert.deepEqual([plan.moved.years, plan.moved.gst?.periodEnd], [undefined, '2029-03-31']);
});
