import assert from 'node:assert/strict';
import test from 'node:test';
import { paidInPart, split } from '../countries/nz/tax.ts';
import { bookInvoice, type Books, type Booking, type Entry } from './booking.ts';
import type { Sale, SalePayment } from './delivery.ts';

const books: Books = {
  currency: 'NZD',
  settings: { registered: true, basis: 'payments', filingMonths: 2, cycleEndMonth: 3, balanceMonth: 3, rounding: 'per_line' },
  tax: { split, paidInPart },
  accounts: { receivable: 'receivable', sales: 'sales', tax: 'tax', taxPending: 'pending' },
  gateway: (gateway) => (gateway === 'card' ? 'clearing' : undefined),
};
const payment = (key: string, date: string, applied: bigint): SalePayment =>
  ({ key, id: key, gateway: 'card', date, currency: 'NZD', applied });
const sale: Sale = {
  number: 'INV-1',
  date: '2026-07-01',
  currency: 'NZD',
  lines: [
    { code: 'standard_sale', net: 100_000n, tax: 15_000n },
    { code: 'exempt', net: 30_000n, tax: 0n },
    { code: 'outside', net: 0n, tax: 0n },
  ],
  payments: [],
};
const booked = (change: Partial<Sale> = {}, given = books) => {
  const booking = bookInvoice('i1', { ...sale, ...change }, given);
  assert.ok('lines' in booking);
  return booking as Booking;
};
const reason = (change: Partial<Sale>, given = books) => {
  const booking = bookInvoice('i1', { ...sale, ...change }, given);
  return 'reason' in booking ? booking.reason : undefined;
};
const shown = (entry?: Entry) => entry?.lines.map(({ account, side, amount }) => `${side} ${account} ${amount}`);

test('an invoice owes its total, and its tax waits to be paid', () => {
  const { lines, invoice, payments } = booked();
  assert.equal(lines.length, 2);
  assert.match(invoice!.key, /^acc:inv\/[0-9a-f]{32}\/1$/);
  assert.equal(invoice!.date, '2026-07-01');
  assert.deepEqual(shown(invoice), ['debit receivable 145000', 'credit sales 130000', 'credit pending 15000']);
  assert.deepEqual(payments, []);
});

test('part payments clear into the gateway account and release tax to the cent, in date order', () => {
  const { payments, lines } = booked({ payments: [payment('b', '2026-07-09', 95_000n), payment('a', '2026-06-30', 50_000n)] });
  assert.deepEqual(payments.map(({ key, entry }) => [key, entry.date]), [
    ['a', '2026-06-30'],
    ['b', '2026-07-09'],
  ]);
  assert.deepEqual(shown(payments[0]!.entry), [
    'debit clearing 50000',
    'credit receivable 50000',
    'debit pending 5172',
    'credit tax 5172',
  ]);
  assert.deepEqual(shown(payments[1]!.entry), [
    'debit clearing 95000',
    'credit receivable 95000',
    'debit pending 9828',
    'credit tax 9828',
  ]);
  assert.deepEqual(lines.map(({ dueGross, dueTax }) => [dueGross, dueTax]), [
    [115_000n, 15_000n],
    [30_000n, 0n],
  ]);
});

test('payments of one day release the same tax in whatever order they are sent', () => {
  const one = payment('a', '2026-07-09', 50_000n);
  const other = payment('b', '2026-07-09', 95_000n);
  const given = booked({ payments: [one, other] });
  assert.deepEqual(booked({ payments: [other, one] }), given);
  assert.equal(new Set([given.invoice!, ...given.payments.map(({ entry }) => entry)].map(({ key }) => key)).size, 3);
  assert.notEqual(given.invoice!.key, (bookInvoice('i2', sale, books) as Booking).invoice!.key);
});

test('without registration no tax moves, and an invoice with no money has no entry', () => {
  const unregistered = { ...books, settings: undefined };
  const lines = [{ code: 'outside' as const, net: 1000n, tax: 0n }];
  const { payments } = booked({ lines, payments: [payment('a', '2026-07-09', 1000n)] }, unregistered);
  assert.deepEqual(shown(payments[0]!.entry), ['debit clearing 1000', 'credit receivable 1000']);
  assert.equal(booked({ lines: [] }).invoice, undefined);
});

test('what cannot be booked names why', () => {
  assert.equal(reason({ currency: 'USD' }), 'NO_RATE');
  assert.equal(reason({ payments: [{ ...payment('a', '2026-07-09', 1n), currency: 'USD' }] }), 'NO_RATE');
  assert.equal(reason({ payments: [{ ...payment('a', '2026-07-09', 1n), gateway: 'cash' }] }), 'UNKNOWN_GATEWAY');
  assert.equal(reason({}, { ...books, settings: undefined }), 'BAD_VALUE');
  const discounted = [sale.lines[0]!, { code: 'outside' as const, net: -115_000n, tax: 0n }];
  assert.equal(reason({ lines: discounted }), 'BAD_VALUE');
  assert.equal(reason({ lines: [{ code: 'standard_sale', net: 20_000_000n, tax: 3_000_000n }] }), 'BAD_VALUE');
  assert.equal(reason({ date: '2010-09-30' }), 'BAD_VALUE');
  assert.equal(reason({ payments: [payment('a', '2026-07-09', 145_001n)] }), 'BAD_VALUE');
});
