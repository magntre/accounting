import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newZealand } from '../countries/nz/index.ts';
import type { Dated } from '../tax/settings.ts';
import { judgeCoding, type Account, type Part } from './parts.ts';

const account = (code: string, role: string | null = null, bank = false, stopped = false): Account => ({ id: `id-${code}`, code, role, bank, stopped });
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

type With = { accounts?: Account[]; settings?: Dated | null };

function judged(amount: bigint, parts: Part[], { accounts: chart = accounts, settings: registered = settings }: With = {}) {
  const line = { date: '2025-05-01', amount, currency: 'NZD', bank: 'id-100' };
  return judgeCoding(parts, { line, accounts: chart, country: newZealand, settings: registered ?? undefined, invoicesOpen: false });
}

function booked(amount: bigint, parts: Part[], more?: With) {
  const result = judged(amount, parts, more);
  assert.ok('lines' in result, JSON.stringify(result, (_, value) => (typeof value === 'bigint' ? String(value) : value)));
  return {
    entry: result.lines.map(({ account, side, amount }) => `${side} ${account.slice(3)} ${amount}`),
    held: result.held!.map(({ position, kind, amount, home }) => [position, kind, amount, home]),
    rows: result.rows.map(({ direction, code, net, tax, gross }) => [direction, code, net, tax, gross]),
  };
}

const refusals = (amount: bigint, parts: Part[], more?: With) => {
  const result = judged(amount, parts, more);
  return 'refused' in result ? result.refused.map((problem) => `${'column' in problem ? problem.column : ''} ${problem.code}`) : [];
};

const held = (amount: string, more: Record<string, string> = {}) => ({ account: '250', amount, ...more });
const deposit = (amount: string, tax?: string) => held(amount, { held: 'deposit', ...(tax && { tax }) });
const money = (amount: string) => held(amount, { held: 'money' });

test('a deposit owes the whole amount and counts its GST at once, out of the unpaid GST account', () => {
  assert.deepEqual(booked(11500n, [deposit('115.00', 'standard_sale')]), {
    entry: ['debit 100 11500', 'credit 250 11500', 'debit 830 1500', 'credit 820 1500'],
    held: [[1, 'deposit', 11500n, 11500n]],
    rows: [['sale', 'standard_sale', 10000n, 1500n, 11500n]],
  });
});

test('a deposit on a sale of two kinds is split into one part for each code', () => {
  assert.deepEqual(booked(31500n, [deposit('115.00', 'standard_sale'), { ...deposit('200.00', 'zero_sale'), reason: 'exported_goods' }]), {
    entry: ['debit 100 31500', 'credit 250 11500', 'debit 830 1500', 'credit 820 1500', 'credit 250 20000'],
    held: [
      [1, 'deposit', 11500n, 11500n],
      [2, 'deposit', 20000n, 20000n],
    ],
    rows: [
      ['sale', 'standard_sale', 10000n, 1500n, 11500n],
      ['sale', 'zero_sale', 20000n, 0n, 20000n],
    ],
  });
});

test('money held with nothing agreed is outside GST, beside a sale on the same line', () => {
  assert.deepEqual(booked(16500n, [{ account: '200', amount: '115.00', tax: 'standard_sale' }, money('50.00')]), {
    entry: ['debit 100 16500', 'credit 200 10000', 'credit 820 1500', 'credit 250 5000'],
    held: [[2, 'money', 5000n, 5000n]],
    rows: [
      ['sale', 'standard_sale', 10000n, 1500n, 11500n],
      ['none', 'outside', 5000n, 0n, 5000n],
    ],
  });
});

test('books that are not registered hold both kinds with no code', () => {
  assert.deepEqual(booked(15000n, [deposit('100.00'), money('50.00')], { settings: null }), {
    entry: ['debit 100 15000', 'credit 250 10000', 'credit 250 5000'],
    held: [
      [1, 'deposit', 10000n, 10000n],
      [2, 'money', 5000n, 5000n],
    ],
    rows: [],
  });
});

test('a deposit outside GST may be taken on any basis, a taxed or zero rated one only where GST counts when paid', () => {
  for (const basis of ['invoice', 'hybrid'] as const) {
    const more = { settings: { ...settings, basis } };
    assert.deepEqual(booked(5000n, [deposit('50.00', 'outside')], more).entry, ['debit 100 5000', 'credit 250 5000']);
    assert.deepEqual(booked(5000n, [money('50.00')], more).entry, ['debit 100 5000', 'credit 250 5000']);
    for (const code of ['standard_sale', 'zero_sale']) {
      assert.deepEqual(refusals(11500n, [deposit('115.00', code)], more), ['held not-built']);
    }
  }
});

test('what is not said, or cannot be held yet, is refused by name', () => {
  assert.deepEqual(refusals(5000n, [held('50.00')]), ['held held_kind']);
  assert.deepEqual(refusals(5000n, [held('50.00', { held: 'gift' })]), ['held held_kind']);
  assert.deepEqual(refusals(5000n, [held('50.00', { held: 'voucher' })]), ['held not-built']);
  assert.deepEqual(refusals(-5000n, [money('-50.00')]), ['amount not-built']);
  assert.deepEqual(refusals(5000n, [deposit('50.00')]), ['tax tax_code']);
  assert.deepEqual(refusals(5000n, [deposit('50.00', 'standard_purchase')]), ['tax tax_code']);
  assert.deepEqual(refusals(5000n, [held('50.00', { held: 'money', tax: 'standard_sale' })]), ['tax tax_code']);
  assert.deepEqual(refusals(5000n, [{ account: '200', amount: '50.00', tax: 'outside', held: 'money' }]), ['held bad_parts']);
  const stopped = [...accounts.slice(0, 2), account('250', 'money_held', false, true), ...accounts.slice(3)];
  assert.deepEqual(refusals(5000n, [money('50.00')], { accounts: stopped }), ['account account_stopped']);
  const none = accounts.filter(({ role }) => role !== 'money_held');
  assert.deepEqual(refusals(5000n, [{ account: '200', amount: '50.00', tax: 'outside', held: 'money' }], { accounts: none }), ['account no_role']);
  const without = accounts.filter(({ role }) => role !== 'tax_pending');
  assert.deepEqual(refusals(11500n, [deposit('115.00', 'standard_sale')], { accounts: without }), ['account no_role']);
});

test('a deposit in another currency is held in that currency, with its GST worked out on the home value', () => {
  const line = { date: '2025-05-01', amount: 11500n, currency: 'USD', bank: 'id-100' };
  const foreign = { currency: 'NZD', toHome: (amount: bigint) => (amount * 16n) / 10n, clearing: 'id-840', result: 'id-850' };
  const result = judgeCoding([deposit('115.00', 'standard_sale')], { line, accounts, country: newZealand, settings, foreign, invoicesOpen: false });
  assert.ok('lines' in result);
  assert.deepEqual(result.held, [{ position: 1, kind: 'deposit', amount: 11500n, home: 18400n, currency: 'USD' }]);
  assert.deepEqual(result.rows.map(({ home }) => home), [{ net: 16000n, tax: 2400n, gross: 18400n }]);
  assert.deepEqual(
    result.lines.map(({ account, side, amount, currency }) => `${side} ${account.slice(3)} ${amount} ${currency}`),
    ['debit 100 11500 USD', 'credit 840 11500 USD', 'debit 840 18400 NZD', 'credit 250 18400 NZD', 'debit 830 2400 NZD', 'credit 820 2400 NZD'],
  );
});

test('books that are not registered take no GST code on a deposit', () => {
  assert.deepEqual(refusals(5000n, [deposit('50.00', 'standard_sale')], { settings: null }), ['tax not-registered']);
});
