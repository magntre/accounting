import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CalculatedPay } from '../../../../libs/payroll-nz/src/nz/calc/pay-run.ts';
import { nzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import { readFile } from 'node:fs/promises';
import { answersFor, asPaid, extraCentsOf, figuresOf, overpaidBy, overpaymentAnswers } from './overpaid.ts';
import { pastRunOf } from './facts.ts';
import { written } from './stored.ts';

const pay = (gross: bigint, paye: bigint): CalculatedPay =>
  ({
    lines: [],
    gross: nzd(gross),
    paye: nzd(paye),
    studentLoan: nzd(0n),
    kiwisaverEmployee: nzd(0n),
    deductions: [],
    net: nzd(gross - paye),
    kiwisaverEmployer: nzd(0n),
    esct: nzd(0n),
  }) as unknown as CalculatedPay;

const of = (employmentId: string, gross: bigint, paye: bigint) => ({ employmentId, pay: pay(gross, paye) });

test('only a lower gross that leaves less net is money paid too much', () => {
  const before = [of('less', 10_000n, 1_000n), of('same', 10_000n, 1_000n), of('taxed', 10_000n, 1_000n), of('more', 10_000n, 1_000n)];
  const now = [of('less', 5_000n, 500n), of('same', 10_000n, 1_000n), of('taxed', 10_000n, 2_000n), of('more', 11_000n, 1_100n), of('new', 100n, 0n)];
  assert.deepEqual([...overpaidBy(now, before)].map(([who, { overCents }]) => [who, overCents]), [['less', 4_500n]]);
});

test('each person paid too much is answered for, and nobody else', () => {
  const over = new Map([['kiri', { overCents: 100n, was: pay(10n, 0n) }]]);
  const answer = (employmentId: string) => ({ employmentId, answer: 'agreed' as const });
  const given = answersFor(over, [answer('kiri')]);
  assert.ok(!('refused' in given));
  assert.deepEqual(given.map(({ employmentId, overCents }) => [employmentId, overCents]), [['kiri', 100n]]);
  for (const wrong of [[], [answer('sam')], [answer('kiri'), answer('sam')], [answer('kiri'), answer('kiri')]]) {
    const refused = answersFor(over, wrong);
    assert.ok('refused' in refused);
    assert.equal(refused.refused[0]?.code, 'unanswered');
  }
});

test('the database takes the same answers', async () => {
  const migration = await readFile(new URL('../../migrations/0027_overpayments.sql', import.meta.url), 'utf8');
  const listed = /answer IN \(([^)]*)\)/.exec(migration)![1]!;
  assert.deepEqual(listed.split(',').map((one) => one.trim().replaceAll("'", '')), [...overpaymentAnswers]);
});

test('the extra pay of what was paid stays with it, not that of the correction', () => {
  const bonus = (cents: bigint) => ({ ...pay(10_000n, 1_000n), lines: [{ kind: 'extra', name: 'Bonus', amount: nzd(cents) }] }) as never;
  const paid = asPaid(bonus(700n), figuresOf(bonus(0n)));
  assert.deepEqual([extraCentsOf(paid), figuresOf(paid).extraCents, extraCentsOf(bonus(700n))], [0n, 0n, 700n]);
});

test('money neither paid back nor agreed keeps the paid figures and shows the difference on its own line', () => {
  const paid = asPaid(pay(5_000n, 500n), figuresOf(pay(10_000n, 1_000n)));
  assert.deepEqual([paid.gross, paid.paye, paid.net], [nzd(10_000n), nzd(1_000n), nzd(9_000n)]);
  assert.deepEqual(paid.lines.map((line) => line.amount), [nzd(5_000n)]);
  assert.equal(asPaid(paid, null), paid);
});

test('an earlier run is read with what was paid for tax, and what was worked out for everything else', () => {
  const run = { periodFrom: '2027-03-01', periodTo: '2027-03-07', paidOn: '2027-03-10', hoursIds: ['h'], leaveIds: [] };
  const worked = written({ ...pay(48_000n, 40_000n), lines: [] });
  const read = pastRunOf({ ...run, pay: worked, paid: null });
  assert.deepEqual([read.grossCents, read.taxedOrdinaryCents], [48_000n, undefined]);
  const kept = pastRunOf({ ...run, pay: worked, paid: written(figuresOf({ ...pay(52_000n, 43_000n), lines: [] })) });
  assert.deepEqual([kept.grossCents, kept.taxedOrdinaryCents], [48_000n, 52_000n]);
});
