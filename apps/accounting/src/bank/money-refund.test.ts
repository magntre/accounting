import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newZealand } from '../countries/nz/index.ts';
import type { Found } from '../documents/held-source.ts';
import type { Dated } from '../tax/settings.ts';
import { judgeRefund, readRefund, type Refund } from './money-refund.ts';
import { judgeCoding, type Account, type Foreign, type Part } from './parts.ts';

const account = (code: string, role: string | null = null, bank = false): Account => ({ id: `id-${code}`, code, role, bank });
const accounts = [
  account('100', null, true),
  account('200'),
  account('250', 'money_held'),
  account('820', 'tax'),
  account('830', 'tax_pending'),
];
const settings: Dated = {
  startsOn: '2024-04-01',
  registered: true,
  basis: 'payments',
  filingMonths: 6,
  cycleEndMonth: 3,
  balanceMonth: 3,
  rounding: 'per_line',
};
const noRate = [null, null, null, null];
const usdRate = ['0.6765', 'foreign_per_home', '2025-05-01', 'typed'];

const source = (more: Partial<Found> = {}): Found => ({
  kind: 'deposit',
  currency: 'NZD',
  contact: 'buyer',
  date: '2025-05-01',
  state: 'booked',
  stands: true,
  amount: 11500n,
  home: 11500n,
  taxRow: { direction: 'sale', code: 'standard_sale', reason: null, rate: noRate },
  ...more,
});

const sums = (net: bigint, tax: bigint, gross: bigint, home = { net, tax, gross }) => ({ net, tax, gross, home });

type With = { foreign?: Foreign; currency?: string; registered?: boolean };

function booked(line: bigint, parts: Part[], refunds: Refund[], { foreign, currency = 'NZD', registered = true }: With = {}) {
  const result = judgeCoding(parts, {
    line: { date: '2025-06-01', amount: line, currency, bank: 'id-100' },
    accounts: [...accounts, account('840', 'fx_clearing'), account('850', 'fx_result')],
    country: newZealand,
    settings: registered ? settings : undefined,
    invoicesOpen: false,
    foreign,
    refunds: new Map(refunds.map((refund, index) => [index, refund])),
  });
  assert.ok('lines' in result, JSON.stringify(result, (_, value) => (typeof value === 'bigint' ? String(value) : value)));
  return {
    entry: result.lines.map(({ account, side, amount, currency: own }) => `${side} ${account.slice(3)} ${amount}${own ? ` ${own}` : ''}`),
    refunds: result.refunds!.map(({ amount, home }) => [amount, home]),
    rows: result.rows.map(({ direction, code, net, tax, gross, home, rate }) => [direction, code, net, tax, gross, home?.tax, rate?.[0]]),
  };
}

const back = (amount: string) => ({ account: '250', amount, from: 'deposit', fromPart: '1' });

test('a deposit given back takes its GST off again and puts it back in the unpaid GST account', () => {
  const took = { home: 4600n, row: sums(4000n, 600n, 4600n) };
  const refund = { from: 'deposit', part: 1, amount: 4600n, took, source: source() };
  assert.deepEqual(booked(-4600n, [back('-46.00')], [refund]), {
    entry: ['credit 100 4600', 'debit 250 4600', 'credit 830 600', 'debit 820 600'],
    refunds: [[4600n, 4600n]],
    rows: [['sale', 'standard_sale', -4000n, -600n, -4600n, undefined, undefined]],
  });
});

test('money held with nothing agreed is given back with no tax, registered or not', () => {
  const plain = { from: 'deposit', part: 1, amount: 5000n, took: { home: 5000n }, source: source({ kind: 'money', taxRow: null }) };
  assert.deepEqual(booked(-5000n, [back('-50.00')], [plain]), {
    entry: ['credit 100 5000', 'debit 250 5000'],
    refunds: [[5000n, 5000n]],
    rows: [],
  });
  assert.deepEqual(booked(-5000n, [back('-50.00')], [plain], { registered: false }).entry, ['credit 100 5000', 'debit 250 5000']);
});

test('a foreign deposit leaves at the value it arrived at, and the difference from what was paid out is exchange', () => {
  const foreign = { currency: 'NZD', toHome: (amount: bigint) => (amount * 16n) / 10n, carried: -18400n, clearing: 'id-840', result: 'id-850' };
  const took = { home: 17000n, row: sums(10000n, 1500n, 11500n, { net: 14783n, tax: 2217n, gross: 17000n }) };
  const refund = { from: 'deposit', part: 1, amount: 11500n, took, source: source({ currency: 'USD', home: 17000n }) };
  refund.source.taxRow!.rate = usdRate;
  assert.deepEqual(booked(-11500n, [back('-115.00')], [refund], { foreign, currency: 'USD' }), {
    entry: [
      'credit 100 11500 USD',
      'debit 840 11500 USD',
      'credit 840 18400 NZD',
      'debit 250 17000 NZD',
      'credit 830 2217 NZD',
      'debit 820 2217 NZD',
      'debit 850 1400 NZD',
    ],
    refunds: [[11500n, 17000n]],
    rows: [['sale', 'standard_sale', -10000n, -1500n, -11500n, -2217n, '0.6765']],
  });
});

test('money is given back only to its own customer, in its own currency, after it came and while some is left', () => {
  const line = { date: '2025-06-01', currency: 'NZD', contact: 'buyer' };
  const nothing = { amount: 0n, home: 0n, row: sums(0n, 0n, 0n) };
  const refusal = (more: Partial<Found> = {}, amount = 11500n, used = nothing, registered = true) => {
    const found = judgeRefund({ source: source(more), used, line, amount, registered });
    return found && `${found.column} ${found.code}`;
  };
  assert.equal(refusal(), undefined);
  assert.equal(refusal({ stands: false }), 'from unknown_held');
  assert.equal(refusal({ state: 'pending' }), 'from not_booked');
  assert.equal(refusal({ contact: 'other' }), 'from other_customer');
  assert.equal(refusal({ currency: 'USD' }), 'from not-built');
  assert.equal(refusal({ date: '2025-06-02' }), 'from bad_date');
  assert.equal(refusal({}, 11501n), 'amount outstanding');
  assert.equal(refusal({}, 1n, { ...nothing, amount: 11500n }), 'amount outstanding');
  const taxed = { row: sums(10000n, 0n, 10000n) };
  assert.equal(refusal(taxed, 11500n, nothing, false), 'from not-registered');
  assert.equal(refusal({}, 11500n, nothing, false), undefined);
});

test('a part that gives money back says which money, how much with a minus and nothing else', () => {
  const id = '6F9619FF-8B86-4D01-B42D-00C04FC964FF';
  const read = (more: Record<string, string> = {}) => readRefund({ account: '250', amount: '-46.00', from: id, fromPart: '2', ...more }, 'NZD');
  assert.deepEqual(read(), { from: id.toLowerCase(), part: 2, amount: 4600n });
  const refusal = (more: Record<string, string>) => {
    const found = read(more);
    return 'code' in found && `${found.column} ${found.code}`;
  };
  for (const field of ['held', 'tax', 'reason', 'supplyInfo']) assert.equal(refusal({ [field]: 'x' }), `${field} bad_parts`);
  assert.equal(refusal({ from: 'x' }), 'from bad_parts');
  for (const fromPart of ['', '0', '1000', '01']) assert.equal(refusal({ fromPart }), 'from bad_parts');
  for (const amount of ['46.00', '0.00', '-x']) assert.equal(refusal({ amount }), 'amount bad_amount');
});
