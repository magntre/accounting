import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newZealand } from '../countries/nz/index.ts';
import type { Dated } from '../tax/settings.ts';
import { judgeCoding, readParts, type Account, type Given, type Part } from './parts.ts';

const account = (code: string, role: string | null = null, bank = false): Account => ({ id: `id-${code}`, code, role, bank });
const accounts = [account('100', null, true), account('200'), account('400'), account('820', 'tax'), account('610', 'receivable')];
const settings: Dated = {
  startsOn: '2024-04-01',
  registered: true,
  basis: 'payments',
  filingMonths: 6,
  cycleEndMonth: 3,
  balanceMonth: 3,
  rounding: 'per_line',
};

function judged(amount: bigint, parts: Part[], more: Partial<Given> = {}) {
  const line = { date: '2025-05-01', amount, currency: 'NZD', bank: 'id-100' };
  return judgeCoding(parts, { line, accounts, country: newZealand, settings, ...more });
}

const entry = (amount: bigint, parts: Part[], more?: Partial<Given>) => {
  const result = judged(amount, parts, more);
  assert.ok('lines' in result, JSON.stringify(result, (_, value) => (typeof value === 'bigint' ? String(value) : value)));
  return result.lines.map(({ account, side, amount }) => `${side} ${account.slice(3)} ${amount}`);
};

const codes = (amount: bigint, parts: Part[], more?: Partial<Given>) => {
  const result = judged(amount, parts, more);
  return 'refused' in result ? result.refused.map(({ code }) => code) : [];
};

const sale = { account: '200', amount: '115.00', tax: 'standard_sale' };
const purchase = { account: '400', amount: '-115.00', tax: 'standard_purchase', supplyInfo: 'held' };

test('a sale credits income and tax, a purchase debits expense and tax', () => {
  assert.deepEqual(entry(11500n, [sale]), ['debit 100 11500', 'credit 200 10000', 'credit 820 1500']);
  assert.deepEqual(entry(-11500n, [purchase]), ['credit 100 11500', 'debit 400 10000', 'debit 820 1500']);
});

test('a purchase is positive in its tax row, as a sale is, and a refund negative', () => {
  const amounts = (amount: bigint, part: Part) => {
    const result = judged(amount, [part]);
    return 'rows' in result && result.rows.map(({ net, tax, gross }) => [net, tax, gross]);
  };
  assert.deepEqual(amounts(11500n, sale), [[10000n, 1500n, 11500n]]);
  assert.deepEqual(amounts(-11500n, purchase), [[10000n, 1500n, 11500n]]);
  assert.deepEqual(amounts(11500n, { ...purchase, amount: '115.00' }), [[-10000n, -1500n, -11500n]]);
});

test('a payout is split into a clearing amount and a fee of the other sign', () => {
  const parts = [
    { account: '200', amount: '345.00', tax: 'outside' },
    { account: '400', amount: '-10.00', tax: 'exempt' },
  ];
  assert.deepEqual(entry(33500n, parts), ['debit 100 33500', 'credit 200 34500', 'debit 400 1000']);
});

test('a warning for tax without supply information and a hint for a sale', () => {
  const result = judged(-11500n, [{ ...purchase, supplyInfo: 'not_held' }]);
  assert.ok('rows' in result);
  assert.equal(result.rows[0].supplyInfo, 'not_held');
  assert.match(result.warnings[0], /supply information/);
  assert.deepEqual(result.hints, []);
  const sold = judged(11500n, [sale]);
  assert.match(('hints' in sold && sold.hints[0]) || '', /clearing account/);
});

test('a purchase whose tax rounds to nothing may say whether supply information is held, and records nothing', () => {
  for (const supplyInfo of ['held', 'not_held', undefined]) {
    const result = judged(-3n, [{ ...purchase, amount: '-0.03', supplyInfo }]);
    assert.ok('rows' in result);
    assert.deepEqual([result.rows[0].tax, result.rows[0].supplyInfo, result.warnings], [0n, null, []]);
  }
  assert.deepEqual(codes(-3n, [{ ...purchase, amount: '-0.03', supplyInfo: 'maybe' }]), ['supply_info']);
  assert.deepEqual(codes(-3n, [{ ...purchase, amount: '-0.03', tax: 'zero_purchase' }]), ['supply_info']);
});

test('each thing that is refused', () => {
  const cases: [bigint, Part[], string, Partial<Given>?][] = [
    [11500n, [{ ...sale, account: '999' }], 'unknown_account'],
    [11500n, [{ ...sale, account: '100' }], 'account'],
    [11500n, [{ ...sale, account: '610' }], 'account'],
    [11500n, [{ ...sale, account: '820' }], 'account'],
    [11500n, [{ ...sale, amount: '0.00' }], 'bad_amount'],
    [11500n, [{ ...sale, amount: '115.001' }], 'bad_amount'],
    [11500n, [{ ...sale, amount: '1,15' }], 'bad_amount'],
    [11500n, [{ ...sale, amount: '99999999999999999999.00' }], 'bad_amount'],
    [11500n, [{ account: '200', amount: '115.00' }], 'tax_code'],
    [11500n, [{ ...sale, tax: 'reverse_charge' }], 'not-built'],
    [11500n, [{ ...sale, supplyInfo: 'held' }], 'supply_info'],
    [-11500n, [{ ...purchase, supplyInfo: undefined }], 'supply_info'],
    [11400n, [sale], 'sum'],
    [0n, [sale, { ...sale, amount: '-115.00' }], 'no_amount'],
    [-11500n, [{ ...purchase, tax: 'exempt' }], 'supply_info'],
    [11500n, [sale], 'no_tax_account', { accounts: accounts.filter(({ role }) => role !== 'tax') }],
    [11500n, [sale], 'not-registered', { settings: undefined }],
  ];
  for (const [amount, parts, code, more] of cases) assert.deepEqual(codes(amount, parts, more), [code]);
});

test('the sale parts of a line are limited together, so a split passes no limit', () => {
  const half = { ...sale, amount: '115000.00' };
  assert.deepEqual(codes(23000000n, [half, half]), ['not-built', 'not-built']);
  assert.deepEqual(codes(11500000n, [half]), []);
});

test('without registration a part has no code and no tax row', () => {
  const result = judged(11500n, [{ account: '200', amount: '115.00' }], { settings: undefined });
  assert.ok('rows' in result);
  assert.deepEqual([result.rows.length, result.lines.length], [0, 2]);
});

test('a clearing account takes a payout with the code outside, never as a sale', () => {
  const clearing = [...accounts, account('630', 'gateway_clearing')];
  const payout = { account: '630', amount: '115.00', tax: 'outside' };
  assert.deepEqual(entry(11500n, [payout], { accounts: clearing }), ['debit 100 11500', 'credit 630 11500']);
  assert.deepEqual(codes(11500n, [{ ...payout, tax: 'standard_sale' }], { accounts: clearing }), ['account']);
});

test('the tax account takes a payment to the tax office with the code outside', () => {
  assert.deepEqual(entry(-5000n, [{ account: '820', amount: '-50.00', tax: 'outside' }]), ['credit 100 5000', 'debit 820 5000']);
});

test('the parts file is a short array of known text fields', () => {
  const read = (text: string) => readParts(new TextEncoder().encode(text));
  assert.deepEqual(read(JSON.stringify([sale])), [sale]);
  for (const text of ['', '{}', '[]', '[null]', '[{"account":"200","amount":1}]', '[{"account":"2","amount":"1","tax":1}]', '[{"account":"2","amount":"1","x":"y"}]']) {
    assert.ok('refused' in read(text), text);
  }
  assert.ok('refused' in readParts(new Uint8Array([91, 34, 255, 34, 93])));
  assert.ok('refused' in read(JSON.stringify(Array(51).fill(sale))));
  assert.ok(Array.isArray(read(JSON.stringify(Array(50).fill(sale)))));
  assert.ok('refused' in read(JSON.stringify([{ ...sale, reason: 'x'.repeat(32 * 1024) }])));
});
