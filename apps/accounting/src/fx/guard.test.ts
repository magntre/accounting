import assert from 'node:assert/strict';
import test from 'node:test';
import { judgeRates, parseRange, type Stored } from './guard.ts';
import type { RateRow } from './rate-file.ts';

const limits = { ranges: new Map([['USD', parseRange('1-3')!]]), maxChangePercent: 10n };
const stored = (date: string, quoted: string): Stored => ({
  currency: 'USD',
  date,
  quoted,
  quote: 'home_per_foreign',
  source: 'x',
});
const row = (date: string, quoted: string, more: Partial<RateRow> = {}): RateRow => ({ ...stored(date, quoted), row: 2, ...more });

const codes = (rows: RateRow[], current: Stored[] = [], confirmed = false) => {
  const judged = judgeRates(rows, current, limits, confirmed);
  return 'refused' in judged ? judged.refused.map(({ code }) => code) : [];
};

const counts = (rows: RateRow[], current: Stored[] = []) => {
  const judged = judgeRates(rows, current, limits, false);
  return 'refused' in judged ? judged : [judged.added.length, judged.corrected, judged.unchanged];
};

test('a move of over the limit from the previous date needs confirming', () => {
  const current = [stored('2026-03-02', '1.5'), stored('2026-03-03', '2')];
  assert.deepEqual(codes([row('2026-03-04', '2.2')], current), []);
  assert.deepEqual(codes([row('2026-03-04', '1.8')], current), []);
  assert.deepEqual(codes([row('2026-03-04', '2.2000000001')], current), ['rate_change']);
  assert.deepEqual(codes([row('2026-03-04', '1.7999999999')], current), ['rate_change']);
  assert.deepEqual(codes([row('2026-03-04', '2.5')], current, true), []);
});

test('a move is measured in home units, whichever way round each rate is quoted', () => {
  const current: Stored[] = [{ ...stored('2026-03-02', '0.625'), quote: 'foreign_per_home' }];
  assert.deepEqual(codes([row('2026-03-03', '1.76')], current), []);
  assert.deepEqual(codes([row('2026-03-03', '1.7600000001')], current), ['rate_change']);
});

test('the previous rate may come from the same file', () => {
  assert.deepEqual(codes([row('2026-03-03', '2.5'), row('2026-03-02', '2')]), ['rate_change']);
});

test('a rate is judged only against the date before it, not against what it corrects or what follows', () => {
  const current = [stored('2026-03-02', '1.6'), stored('2026-03-03', '2.4'), stored('2026-03-05', '1.6')];
  assert.deepEqual(codes([row('2026-03-03', '1.65')], current), []);
  assert.deepEqual(codes([row('2026-03-04', '2.4')], current), []);
});

test('a rate quoted the wrong way round is outside the range, confirmed or not', () => {
  assert.deepEqual(codes([row('2026-03-02', '0.6')]), ['rate_range']);
  assert.deepEqual(codes([row('2026-03-02', '1.6', { quote: 'foreign_per_home' })], [], true), ['rate_range']);
  assert.deepEqual(codes([row('2026-03-02', '0.6', { quote: 'foreign_per_home' })]), []);
  assert.deepEqual(codes([row('2026-03-02', '1')]), []);
  assert.deepEqual(codes([row('2026-03-02', '3')]), []);
});

test('a currency without a range is refused', () => {
  assert.deepEqual(codes([row('2026-03-02', '1.9', { currency: 'EUR' })]), ['no_range']);
});

test('a rate as it stands is not added again, and a different one is counted as a correction', () => {
  const current = [stored('2026-03-02', '1.6')];
  assert.deepEqual(counts([row('2026-03-02', '1.60')], current), [0, 0, 1]);
  assert.deepEqual(counts([row('2026-03-02', '1.6', { source: 'y' })], current), [1, 1, 0]);
  assert.deepEqual(counts([row('2026-03-02', '1.65'), row('2026-03-03', '1.65')], current), [2, 1, 0]);
});

test('a range is two rates, the lower first', () => {
  assert.deepEqual(parseRange('1.2-3'), { low: 12_000_000_000n, high: 30_000_000_000n, shown: '1.2 to 3' });
  for (const text of ['', '1', '3-1', '2-2', '1-2-3', '1,5-3', '0-3', ' 1-3', '1-3.00000000001']) {
    assert.equal(parseRange(text), undefined, text);
  }
});

test('every big step is named, since confirming accepts them all, and other refusals are still cut short', () => {
  const days = Array.from({ length: 25 }, (_, at) => String(at + 1).padStart(2, '0'));
  const stepping = days.map((day, at) => row(`2026-03-${day}`, at % 2 ? '2.9' : '1.5'));
  const named = (rows: RateRow[]) => {
    const judged = judgeRates(rows, [], limits, false);
    assert.ok('refused' in judged);
    return [judged.refused.length, judged.more];
  };
  assert.deepEqual(named(stepping), [24, 0]);
  assert.deepEqual(named([...stepping, row('2026-04-01', '16')]), [20, 5]);
});
