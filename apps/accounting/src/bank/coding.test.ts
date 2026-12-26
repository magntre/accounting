import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planDigest, proposedDigest, type Planned } from './coding.ts';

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
    { lines: [{ account: 'bank', side: 'debit', amount: 11500n }] },
    { paid: [{ position: 1, document: 'one', kind: 'bill', number: '1', amount: 1n, currency: 'NZD', tax: 0n, taxCurrency: 'NZD', dues: [], warnings: [] }] },
  ];
  for (const change of changed) assert.notEqual(planDigest('line', { ...planned, ...change }), digest);
  assert.notEqual(planDigest('other', planned), digest);
  assert.equal(planDigest('line', { ...planned, booked: planned.date }), digest);
  assert.equal(proposedDigest('line', { ...planned, booked: '2030-01-01' }), digest);
  assert.equal(planDigest('LINE', { ...planned, names: new Map([...planned.names, ['other', 'Other']]) }), digest);
});
