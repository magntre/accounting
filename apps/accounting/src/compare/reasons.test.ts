import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countries } from '../countries/countries.ts';
import { bookBill, type BillContext } from '../documents/approval.ts';
import { unpaidTotal } from '../invoices/held.ts';
import { billReasons } from './reasons.ts';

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
  assert.equal(owed(body(), '2027-05-10'), 0n);
  for (const given of ['payments', 'credit_notes', 'applied_credits', 'refunds']) assert.equal(owed(body({ [given]: [{}] })), 0n, given);
  assert.equal(owed(body({}, { total: { amount: '11500', currency: 'USD' } })), 0n);
  assert.equal(owed(body({}, { total: { amount: '115.00', currency: 'NZD' } })), 0n);
  assert.equal(owed(body({}, { total: null })), 0n);
  assert.equal(owed(body({ invoice: null })), 0n);
});
