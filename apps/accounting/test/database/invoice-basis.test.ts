import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, mock, test } from 'node:test';
import { newZealand } from '../../src/countries/nz/index.ts';
import type { Database } from '../../src/database/database.ts';
import { approveInvoice, planInvoice } from '../../src/documents/approve-invoice.ts';
import { approveDraft, planApproval } from '../../src/documents/approve.ts';
import { createDraft, readFields } from '../../src/documents/drafts.ts';
import { createInvoiceDraft, readInvoiceFields } from '../../src/documents/invoice-drafts.ts';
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
    FROM (VALUES ('200', 'income', NULL), ('400', 'expense', NULL), ('610', 'asset', 'receivable'), ('800', 'liability', 'payable'), ('820', 'liability', 'tax'), ('830', 'liability', 'tax_pending'))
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
