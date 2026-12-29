import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planDigest, proposedDigest, type Planned } from './coding.ts';
import { settledOf, taxShown } from './submit-coding.ts';

const planned: Planned = {
  date: '2026-05-01',
  booked: '2026-05-01',
  result: false,
  amount: -11500n,
  currency: 'NZD',
  version: 1,
  registration: 'one',
  lines: [{ account: 'bank', side: 'credit', amount: 11500n }],
  rows: [],
  paid: [],
  exchange: { currency: 'NZD', rows: new Map() },
  warnings: [],
  hints: [],
  codes: new Map([['bank', '100']]),
  names: new Map([['bank', 'Bank']]),
};

test('the digest of a plan changes with anything that was shown or would be booked, and with nothing else', () => {
  const digest = planDigest('line', planned);
  const changed: Partial<Planned>[] = [
    { date: '2026-05-02' },
    { booked: '2026-05-02' },
    { amount: -11501n },
    { currency: 'AUD' },
    { version: 2 },
    { registration: undefined },
    { codes: new Map([['bank', '101']]) },
    { names: new Map([['bank', 'Current account']]) },
    { rows: [{ position: 1, direction: 'purchase', code: 'standard', reason: null, supplyInfo: 'held', net: 100n, tax: 15n, gross: 115n }] },
    { warnings: ['check this'] },
    { hints: ['consider that'] },
    { held: [{ position: 1, kind: 'deposit', amount: 1n, home: 1n, currency: 'NZD' }] },
    { lines: [{ account: 'bank', side: 'debit', amount: 11500n }] },
    { paid: [{ position: 1, document: 'one', kind: 'bill', number: '1', amount: 1n, currency: 'NZD', tax: 0n, taxCurrency: 'NZD', dues: [], warnings: [] }] },
  ];
  for (const change of changed) assert.notEqual(planDigest('line', { ...planned, ...change }), digest);
  const to = (other: string, answers?: string, name = 'Card', otherSide?: string) => {
    const account = { id: 'through', code: '850', role: 'transfers', bank: false };
    return planDigest('line', { ...planned, transfer: { named: '120', to: account, other, answers, shown: { code: '120', name, otherSide } } });
  };
  assert.equal(new Set([digest, to('card'), to('savings'), to('card', 'posting'), to('card', undefined, 'Visa'), to('card', undefined, 'Card', '2025-05-01')]).size, 6);
  assert.notEqual(planDigest('other', planned), digest);
  assert.equal(planDigest('line', { ...planned, booked: planned.date }), digest);
  assert.equal(proposedDigest('line', { ...planned, booked: '2030-01-01' }), digest);
  assert.equal(planDigest('LINE', { ...planned, names: new Map([...planned.names, ['other', 'Other']]) }), digest);
});

test('a plan shows a gain or loss in the home currency, and nothing where there is none', () => {
  const row = { document: 'one', kind: 'bill' as const, number: 'S-1', amount: 10000n, currency: 'USD', tax: 0n, taxCurrency: 'NZD', dues: [], warnings: [] };
  const paid = [1, 2, 3].map((position) => ({ ...row, position }));
  const shown = settledOf({ paid, exchange: { currency: 'NZD', rows: new Map([[1, 500n], [2, -167n], [3, 0n]]) } });
  assert.deepEqual(shown.paid.map(({ exchange }) => exchange), [{ amount: '500', currency: 'NZD' }, { amount: '-167', currency: 'NZD' }, undefined]);
  assert.deepEqual(Object.keys(shown.paid[2]!), ['row', 'kind', 'number', 'amount', 'tax']);
  assert.ok(!('exchange' in shown));
  const whole = settledOf({ paid: [], exchange: { currency: 'NZD', rows: new Map(), line: -450n } });
  assert.deepEqual(whole, { paid: [], exchange: { amount: '-450', currency: 'NZD' } });
});

test('a plan says whether GST was claimed only on money coming back on a purchase', () => {
  const row = (position: number, gross: bigint, supplyInfo: 'held' | 'not_held' | null) =>
    ({ position, direction: 'purchase' as const, code: 'standard_purchase', reason: null, net: gross, tax: 0n, gross, supplyInfo });
  const rows = [row(1, -11500n, 'held'), row(2, -11500n, 'not_held'), row(3, 11500n, 'held'), row(4, -11500n, null)];
  const money = (amount: bigint) => ({ amount: String(amount), currency: 'NZD' });
  assert.deepEqual(taxShown(rows, money).map(({ claimed }) => claimed), [true, false, undefined, undefined]);
});
