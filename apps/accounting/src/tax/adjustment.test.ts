import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reducing, type Claim } from './adjustment.ts';

const claim = (id: string, date: string, gross: bigint, tax: bigint): Claim => ({ id, taxRow: 'row', date, gross, tax, homeGross: gross, homeTax: tax });
const shares = (claims: Claim[], gross: bigint, tax: bigint) =>
  reducing(claims, { gross, tax, homeGross: gross, homeTax: tax }, '2026-07-10').map((made) => [made.id, made.date, made.gross, made.tax]);

test('a credit reduces the newest payment first, and no reduction is dated before its payment', () => {
  const claims = [claim('later', '2026-07-20', 46_00n, 6_00n), claim('earlier', '2026-07-01', 69_00n, 9_00n)];
  assert.deepEqual(shares(claims, 23_00n, 3_00n), [['later', '2026-07-20', -23_00n, -3_00n]]);
  assert.deepEqual(shares(claims, 92_00n, 12_00n), [['later', '2026-07-20', -46_00n, -6_00n], ['earlier', '2026-07-10', -46_00n, -6_00n]]);
});

test('the shares of a reduction add up to the whole of it', () => {
  const claims = [claim('a', '2026-07-01', 100n, 13n), claim('b', '2026-07-01', 100n, 13n), claim('c', '2026-07-01', 100n, 13n)];
  const made = shares(claims, 299n, 38n);
  assert.deepEqual([made.reduce((sum, [, , gross]) => sum + (gross as bigint), 0n), made.reduce((sum, [, , , tax]) => sum + (tax as bigint), 0n)], [-299n, -38n]);
});

test('a reduction in another currency keeps its own home amounts, and they add up too', () => {
  const claims = [
    { id: 'later', taxRow: 'row', date: '2026-07-02', gross: 100n, tax: 13n, homeGross: 170n, homeTax: 22n },
    { id: 'earlier', taxRow: 'row', date: '2026-07-01', gross: 100n, tax: 13n, homeGross: 165n, homeTax: 21n },
  ];
  const made = reducing(claims, { gross: 150n, tax: 20n, homeGross: 251n, homeTax: 33n }, '2026-07-10');
  assert.deepEqual(made.map((share) => [share.gross, share.tax, share.homeGross, share.homeTax]), [
    [-100n, -13n, -167n, -22n],
    [-50n, -7n, -84n, -11n],
  ]);
});

test('payments that hold less than the money credited fail loudly, so no GST is lost unsaid', () => {
  assert.throws(() => shares([claim('only', '2026-07-01', 23_00n, 3_00n)], 46_00n, 6_00n), /its GST would be lost/);
  assert.throws(() => shares([], 1n, 0n), /its GST would be lost/);
});
