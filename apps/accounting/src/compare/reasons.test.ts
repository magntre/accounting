import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countries } from '../countries/countries.ts';
import { bookBill, type BillContext } from '../documents/approval.ts';
import { heldSale, unpaidTotal } from '../invoices/held.ts';
import { billReasons, missingReasons, saleReasons, wholeEntries } from './reasons.ts';

const accounts = [
  { id: 'rent', code: '469', role: null, bank: false },
  { id: 'owing', code: '800', role: 'payable', bank: false },
  { id: 'pending', code: '821', role: 'tax_pending', bank: false },
];
const context: BillContext = {
  currency: 'NZD',
  country: countries.find(({ code }) => code === 'NZ')!,
  accounts,
  settingsAt: () => ({ registered: true, basis: 'payments', filingMonths: 6, cycleEndMonth: 3, balanceMonth: 3, rounding: 'per_line' }),
  control: { payable: 'owing', taxPending: 'pending' },
};
const bill = bookBill(
  'd1',
  {
    supplier: 'Landlord',
    number: 'R-1',
    date: '2027-05-10',
    dueDate: null,
    currency: null,
    reference: null,
    note: null,
    lines: [{ description: null, account: '469', amount: '57500', taxCode: 'standard_purchase', tax: null }],
  },
  'held',
  context,
);

test('a draft bill of 575.00 would take 500.00 off the rent, 75.00 off the pending tax and add 575.00 to what is owed', () => {
  assert.ok(!('refused' in bill));
  const seen = billReasons(bill, accounts, '2027-04-01').map(({ code, amount, earlierYear }) => [code, amount, earlierYear]);
  assert.deepEqual(seen, [['469', -50000n, false], ['821', -7500n, false], ['800', 57500n, false]]);
  assert.equal(billReasons(bill, accounts, '2027-04-01')[0]!.of, 'Landlord of 2027-05-10');
  assert.equal(billReasons(bill, accounts, '2027-04-01', 'R-1')[0]!.of, 'Landlord R-1 of 2027-05-10');
  assert.deepEqual(billReasons(bill, accounts, '2027-06-01').map(({ earlierYear }) => earlierYear), [true, true, true]);
});

test('an unpaid document is known whole only when its booking puts its whole total on what is owed', () => {
  const invoice = { id: 'i', kind: 'invoice' as const, number: 'S-1', party: 'Someone', date: '2027-05-10', currency: 'NZD', total: '115', paid: '0' };
  const bill = { ...invoice, id: 'b', kind: 'bill' as const, number: 'B-1', party: 'Mill' };
  const line = (key: string, code: string, role: string | null, amount: string) => ({ key, code, role, earlierYear: false, amount });
  const lines = [line('i', '610', 'receivable', '115'), line('i', '200', null, '-115'), line('b', '469', null, '115'), line('b', '800', 'payable', '-115')];
  const whole = wholeEntries([invoice, bill], lines).map(({ what, of, code, amount }) => [what, of, code, amount]);
  assert.deepEqual(whole, [
    ['missing', 'invoice S-1 of 2027-05-10', '610', 115n],
    ['missing', 'invoice S-1 of 2027-05-10', '200', -115n],
    ['missing', 'bill Mill B-1 of 2027-05-10', '469', 115n],
    ['missing', 'bill Mill B-1 of 2027-05-10', '800', -115n],
  ]);
  assert.deepEqual(wholeEntries([{ ...invoice, total: '100' }], lines), []);
  assert.deepEqual(wholeEntries([{ ...invoice, id: 'none' }], lines), []);
});

test('only an unpaid document in the currency compared can be missing as a whole', async () => {
  const asked: unknown[][] = [];
  const client = { query: async (_: string, values: unknown[]) => (asked.push(values), { rows: [] }) } as unknown as Parameters<typeof missingReasons>[0];
  const invoice = { id: 'i', kind: 'invoice' as const, number: 'S-1', party: 'Someone', date: '2027-05-10', currency: 'NZD', total: '115', paid: '0' };
  const open = [invoice, { ...invoice, id: 'part', paid: '1' }, { ...invoice, id: 'usd', currency: 'USD' }];
  await missingReasons(client, 't', '2027-05-31', 'NZD', '2027-04-01', open);
  assert.deepEqual(asked.map((values) => values[4]), [['i']]);
  assert.deepEqual(await missingReasons(client, 't', '2027-05-31', 'NZD', '2027-04-01', open.slice(1)), []);
  assert.equal(asked.length, 1);
});

const body = (given: object = {}, invoice: object = {}) =>
  JSON.stringify({
    invoice: { total: { amount: '11500', currency: 'NZD' }, billing_date: '2027-05-10', ...invoice },
    payments: [],
    credit_notes: [],
    applied_credits: [],
    refunds: [],
    ...given,
  });
const owed = (text: string, openedOn?: string) => unpaidTotal(text, '2027-05-31', 'NZD', openedOn);

test('a held invoice with nothing paid against it owes its total', () => {
  assert.equal(owed(body()), 11500n);
  assert.equal(owed(body(), '2027-05-09'), 11500n);
  assert.equal(owed(body({}, { billing_date: '2027-05-31' })), 11500n);
});

test('a held invoice whose share of what is owed is not known counts nothing', () => {
  assert.equal(owed(body({}, { billing_date: '2027-06-01' })), 0n);
  assert.equal(owed(body({}, { billing_date: undefined })), 0n);
  assert.equal(owed(body(), '2027-05-10'), 0n);
  for (const given of ['payments', 'credit_notes', 'applied_credits', 'refunds']) assert.equal(owed(body({ [given]: [{}] })), 0n, given);
  assert.equal(owed(body({}, { total: { amount: '11500', currency: 'USD' } })), 0n);
  assert.equal(owed(body({}, { total: { amount: '115.00', currency: 'NZD' } })), 0n);
  assert.equal(owed(body({}, { total: null })), 0n);
  assert.equal(owed(body({ invoice: null })), 0n);
});

test('a held invoice says its GST only when all its lines add up to what it says', () => {
  const nzd = (amount: string) => ({ amount, currency: 'NZD' });
  const sale = (lines: unknown, said: object | null = nzd('2000')) =>
    heldSale(body({}, { tax_total: said, lines }), '2027-05-31', 'NZD', undefined);
  const line = (net: string, tax: string) => ({ net: nzd(net), tax: nzd(tax) });
  assert.deepEqual(sale([line('9500', '2000')]), { date: '2027-05-10', total: 11500n, tax: 2000n });
  assert.equal(sale([line('5000', '1500'), line('4500', '500')])!.tax, 2000n);
  const unsaid = [
    sale([line('9500', '2000')], nzd('1500')),
    sale([line('9500', '2000')], null),
    sale([line('9000', '2000')]),
    sale([line('95.00', '2000')]),
    sale([{ net: nzd('9500'), tax: { amount: '2000', currency: 'USD' } }]),
    sale([{ net: nzd('9500') }]),
    sale([null]),
    sale(null),
  ];
  assert.deepEqual(unsaid.map((found) => found!.tax), unsaid.map(() => null));
});

test('a held invoice is owed to the business, and its sale and GST are booked where the invoice says them', () => {
  const roles = [{ code: '610', role: 'receivable' }, { code: '200', role: 'sales' }, { code: '820', role: 'tax' }, { code: '821', role: 'tax_pending' }];
  const settings = { registered: true, filingMonths: 6, cycleEndMonth: 3, balanceMonth: 3, rounding: 'per_line' };
  const registered = {
    country: { tax: { checkSettings: () => undefined } },
    balances: [],
    history: [{ ...settings, startsOn: '2026-04-01', basis: 'payments' }, { ...settings, startsOn: '2027-04-01', basis: 'invoice' }],
  } as unknown as Parameters<typeof saleReasons>[2];
  const read = (tax: bigint | null, date = '2027-03-10', given: typeof registered | null = registered) =>
    saleReasons([{ date, total: 23000n, tax }], roles, given ?? undefined, '2027-04-01').map(({ code, amount, earlierYear }) => [code, amount, earlierYear]);
  assert.deepEqual(read(2000n), [['610', -23000n, true], ['200', 21000n, true], ['821', 2000n, true]]);
  assert.deepEqual(read(2000n, '2027-04-10'), [['610', -23000n, false], ['200', 21000n, false], ['820', 2000n, false]]);
  assert.deepEqual(read(0n), [['610', -23000n, true], ['200', 23000n, true]]);
  assert.deepEqual(read(null), [['610', -23000n, true]]);
  assert.deepEqual(read(2000n, '2026-03-10'), [['610', -23000n, true]]);
  assert.deepEqual(read(2000n, '2027-03-10', null), [['610', -23000n, true]]);
});
