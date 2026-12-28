import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BillDraftFields, BillDraftLine } from '../../../../libs/api/src/routes.ts';
import { countries } from '../countries/countries.ts';
import { bookBill, type BillContext } from './approval.ts';

const context: BillContext = {
  currency: 'NZD',
  openingDate: '2026-03-31',
  country: countries.find(({ code }) => code === 'NZ')!,
  accounts: [
    { id: 'costs', code: '400', role: null, bank: false },
    { id: 'gear', code: '710', role: null, bank: false },
    { id: 'bank', code: '100', role: null, bank: true },
    { id: 'owing', code: '800', role: 'payable', bank: false },
    { id: 'billed', code: '201', role: 'sales', bank: false },
  ],
  settingsAt: (day) =>
    day < '2026-05-01'
      ? undefined
      : { registered: true, basis: 'payments', filingMonths: 6, cycleEndMonth: 3, balanceMonth: 3, rounding: 'per_line' },
  control: { payable: 'owing', taxPending: 'pending' },
};

const line = (given: Partial<BillDraftLine> = {}): BillDraftLine => ({
  description: null,
  account: '400',
  amount: '11500',
  taxCode: 'standard_purchase',
  tax: null,
  ...given,
});

const bill = (given: Partial<BillDraftFields> = {}): BillDraftFields => ({
  supplier: 'Someone',
  number: 'A-1',
  date: '2026-06-01',
  dueDate: null,
  currency: null,
  reference: null,
  note: null,
  lines: [line()],
  ...given,
});

const booked = (fields: BillDraftFields) => {
  const result = bookBill('d1', fields, 'held', context);
  assert.ok(!('refused' in result));
  return result;
};

const problems = (fields: BillDraftFields, supplyInfo: 'held' | null = 'held') => {
  const result = bookBill('d1', fields, supplyInfo ?? undefined, context);
  assert.ok('refused' in result, JSON.stringify(fields));
  return result.refused.map(({ code, row, column }) => [code, row ?? 0, column]);
};

test('a bill line may go to the account for sales, as to any account without a role', () => {
  const { entry } = booked(bill({ lines: [line({ account: '201' })] }));
  assert.deepEqual(entry.lines[0], { account: 'billed', side: 'debit', amount: 10000n });
  assert.deepEqual(problems(bill({ lines: [line({ account: '800' })] })), [['account', 1, 'account']]);
});

test('a bill debits its accounts net and the pending tax, and credits what is owed', () => {
  const { entry, lines } = booked(bill({ lines: [line({ tax: '1501' }), line({ account: '710', amount: '-2300', description: 'returned' })] }));
  assert.deepEqual(entry, {
    key: 'acc:bill/d1/1',
    date: '2026-06-01',
    lines: [
      { account: 'costs', side: 'debit', amount: 9999n },
      { account: 'gear', side: 'credit', amount: 2000n },
      { account: 'pending', side: 'debit', amount: 1201n },
      { account: 'owing', side: 'credit', amount: 9200n },
    ],
  });
  assert.deepEqual(
    lines.map(({ account, tax, supplyInfo, description }) => [account, tax, supplyInfo, description]),
    [
      ['costs', 1501n, 'held', null],
      ['gear', -300n, 'held', 'returned'],
    ],
  );
});

test('tax typed from the paper may be one cent off what the code takes, and no more', () => {
  for (const tax of ['1499', '1500', '1501']) booked(bill({ lines: [line({ tax })] }));
  for (const tax of ['1498', '1502', '0', '-1500']) {
    assert.deepEqual(problems(bill({ lines: [line({ tax })] })), [['tax_amount', 1, 'tax']], tax);
  }
  assert.deepEqual(problems(bill({ lines: [line({ taxCode: 'exempt', tax: '1' })] })), [['tax_amount', 1, 'tax']]);
});

test('a bill before registration has no tax codes and asks for no tax invoice', () => {
  const before = bill({ date: '2026-04-10', lines: [line({ taxCode: null })] });
  const result = bookBill('d1', before, undefined, context);
  assert.ok(!('refused' in result));
  assert.deepEqual(result.lines.map(({ net, tax, supplyInfo }) => [net, tax, supplyInfo]), [[11500n, 0n, null]]);
  assert.deepEqual(problems(bill({ date: '2026-04-10' })), [['not-registered', 1, 'taxCode']]);
});

test('what a bill lacks is said at once, field by field', () => {
  const empty = bill({ supplier: ' ', number: null, date: null, currency: 'GBP', lines: [] });
  assert.deepEqual(problems(empty), [
    ['supplier', 0, 'supplier'],
    ['date', 0, 'date'],
    ['not-built', 0, 'currency'],
    ['lines', 0, 'lines'],
  ]);
  assert.deepEqual(problems(bill({ date: '2026-03-31', dueDate: '2026-03-30' })), [
    ['before_opening', 0, 'date'],
    ['due_date', 0, 'dueDate'],
  ]);
  const lines = [line({ account: '100', amount: null }), line({ account: '800' }), line({ taxCode: 'standard_sale' }), line({ taxCode: null })];
  assert.deepEqual(problems(bill({ lines })), [
    ['account', 1, 'account'],
    ['amount', 1, 'amount'],
    ['account', 2, 'account'],
    ['tax_code', 3, 'taxCode'],
    ['tax_code', 4, 'taxCode'],
  ]);
  assert.deepEqual(problems(bill(), null), [['supply_info', 0, 'supplyInfo']]);
  assert.deepEqual(problems(bill({ lines: [line(), line({ amount: '-11500' })] })), [['total', 0, 'lines']]);
});

test('a bill may have no number', () => {
  for (const number of [null, '  ']) {
    const result = bookBill('b-1', bill({ number }), 'held', context);
    assert.ok(!('refused' in result));
    assert.equal(result.number, '');
  }
});

const rate = { currency: 'USD', date: '2026-06-01', quoted: '0.6', quote: 'foreign_per_home' as const, source: 'typed' };
const dollars: BillContext = {
  ...context,
  foreign: { currency: 'USD', rate, clearing: 'clearing', toHome: (minor) => (minor * 10n + 3n) / 6n },
};

test('a bill in dollars owes dollars and costs their home value, with clearing between them', () => {
  const lines = [line({ amount: '10000' }), line({ account: '710', amount: '1500', taxCode: 'exempt' })];
  const result = bookBill('d1', bill({ currency: 'USD', lines }), 'held', dollars);
  assert.ok(!('refused' in result));
  assert.equal(result.currency, 'USD');
  assert.deepEqual(result.rate, rate);
  assert.deepEqual(
    result.lines.map(({ net, tax, gross, home }) => [net, tax, gross, home]),
    [
      [8696n, 1304n, 10000n, { net: 14494n, tax: 2173n, gross: 16667n }],
      [1500n, 0n, 1500n, { net: 2500n, tax: 0n, gross: 2500n }],
    ],
  );
  assert.deepEqual(result.entry.lines, [
    { account: 'costs', side: 'debit', amount: 14494n, currency: 'NZD' },
    { account: 'gear', side: 'debit', amount: 2500n, currency: 'NZD' },
    { account: 'pending', side: 'debit', amount: 2173n, currency: 'NZD' },
    { account: 'owing', side: 'credit', amount: 11500n },
    { account: 'clearing', side: 'debit', amount: 11500n },
    { account: 'clearing', side: 'credit', amount: 19167n, currency: 'NZD' },
  ]);
});

test('a bill in a currency with no rate for its date is refused, as is a currency that is not built', () => {
  assert.deepEqual(problems(bill({ currency: 'USD' })), [['no_rate', 0, 'currency']]);
  assert.deepEqual(problems(bill({ currency: 'GBP' })), [['not-built', 0, 'currency']]);
  const unrated = bookBill('d1', bill({ currency: 'USD' }), 'held', context);
  assert.deepEqual('refused' in unrated && unrated.refused.map(({ value }) => value), ['USD']);
  const huge = bookBill('d1', bill({ currency: 'USD' }), 'held', { ...dollars, foreign: { ...dollars.foreign!, toHome: () => undefined } });
  assert.deepEqual('refused' in huge && huge.refused.map(({ code }) => code), ['too_large']);
});

const onInvoices: BillContext = {
  ...context,
  settingsAt: () => ({ registered: true, basis: 'invoice', filingMonths: 2, cycleEndMonth: 3, balanceMonth: 3, rounding: 'per_line' }),
  control: { payable: 'owing', taxPending: 'pending', tax: 'gst' },
};

test('on the invoice basis the GST of a bill goes straight to the GST account and is due at issue', () => {
  const result = bookBill('d1', bill(), 'held', onInvoices);
  assert.ok(!('refused' in result));
  assert.equal(result.taxDue, 'issued');
  assert.deepEqual(result.entry.lines, [
    { account: 'costs', side: 'debit', amount: 10000n },
    { account: 'gst', side: 'debit', amount: 1500n },
    { account: 'owing', side: 'credit', amount: 11500n },
  ]);
  assert.equal(booked(bill()).taxDue, 'paid');
});

test('on the invoice basis a bill is refused when no account holds GST', () => {
  const result = bookBill('d1', bill(), 'held', { ...onInvoices, control: { payable: 'owing', taxPending: 'pending' } });
  assert.ok('refused' in result);
  assert.deepEqual(result.refused.map(({ code }) => code), ['no_chart']);
});
