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
import { payOther } from '../../src/documents/paid-other.ts';
import { createDraft, readFields } from '../../src/documents/drafts.ts';
import { addCredit, planCredit } from '../../src/documents/credits.ts';
import { createInvoiceDraft, readInvoiceFields } from '../../src/documents/invoice-drafts.ts';
import { servedMethods } from '../../../../libs/platform-target/src/method-table.ts';
import type { DeliveryRequest } from '../../src/invoices/delivery.ts';
import { listHeld, releaseHeld } from '../../src/invoices/held.ts';
import { invoiceMethods, invoiceService } from '../../src/invoices/service.ts';
import { holdUnbookedSales } from '../../src/invoices/unbooked.ts';
import { bookBillAgain, bookInvoiceAgain } from '../../src/menu/again.ts';
import { markExternal } from '../../src/tax/filing.ts';
import { returnAsItStands } from '../../src/tax/returns.ts';
import { setTax } from '../../src/tax/settings.ts';
import { testDatabase } from '../made-up-books/books.ts';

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

async function send(id: string, date: string, paid: string | undefined, description = 'Consulting') {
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
  const answer = (await receive(request, { tenant, sub: 'billing' } as never, () => {})) as { outcome: string; held_reason?: string };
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
});
