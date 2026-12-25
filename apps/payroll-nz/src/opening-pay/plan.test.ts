import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { Stored as Employment } from '../employments/plan.ts';
import { openingPayColumns, readOpeningPay } from './file.ts';
import { planOpeningPay, type Stored } from './plan.ts';

const today = parseDate('2026-12-01');
const switchesOn = parseDate('2026-10-01');
const employment = (starts = '2026-08-01', ends: string | null = null): Employment => ({
  id: 'm1',
  employee: 'E1',
  role: 'Cook',
  starts: parseDate(starts),
  ends: ends === null ? null : parseDate(ends),
  endReason: ends === null ? null : 'resigned',
  continuesId: null,
});

const cells = {
  employee: 'E1',
  role: 'Cook',
  start: '2026-08-01',
  period_start: '2026-08-01',
  period_end: '2026-08-31',
  earned_on: '2026-08-31',
  kind: 'time-worked',
  amount: '4000',
  contractual: 'yes',
  regular: 'yes',
};
const row = (changes: Partial<typeof cells> = {}) => openingPayColumns.map((column) => ({ ...cells, ...changes })[column]).join();
const september = (changes: Partial<typeof cells> = {}) =>
  row({ period_start: '2026-09-01', period_end: '2026-09-30', earned_on: '2026-09-30', ...changes });

function planned(rows: string[], employments = [employment()], payments: Stored[] = [], recorded = payments.length ? switchesOn : null) {
  const read = readOpeningPay([openingPayColumns.join(), ...rows].join('\n'), today);
  return 'refused' in read ? read : planOpeningPay(read.values, { switchesOn, today }, { switchesOn: recorded, payments }, employments);
}
const refusals = (...of: Parameters<typeof planned>) => {
  const plan = planned(...of);
  return 'refused' in plan ? plan.refused.join('\n') : '';
};

const stored = (changes: Partial<Stored> = {}): Stored => ({
  employee: 'E1',
  role: 'Cook',
  starts: parseDate('2026-08-01'),
  periodStart: parseDate('2026-08-01'),
  periodEnd: parseDate('2026-08-31'),
  earnedOn: parseDate('2026-08-31'),
  kind: 'time-worked',
  amountCents: 400000n,
  contractual: true,
  regular: true,
  ...changes,
});
const storedSeptember = stored({
  periodStart: parseDate('2026-09-01'),
  periodEnd: parseDate('2026-09-30'),
  earnedOn: parseDate('2026-09-30'),
});

test('periods that run from the start of the employment to the switch date are written', () => {
  const plan = planned([september(), row(), row({ kind: 'reimbursement', amount: '0', regular: 'no' })]);
  assert.ok('writes' in plan);
  assert.equal(plan.writes[0]!.employmentId, 'm1');
  assert.equal(plan.writes[0]!.payments.length, 3);
  assert.deepEqual(plan.writes[0]!.payments[1], { row: 3, ...stored() });
});

test('a gap or an overlap is refused by its dates', () => {
  assert.match(refusals([september()]), /no pay period covers 2026-08-01 to 2026-08-31/);
  assert.match(refusals([row()]), /no pay period covers 2026-09-01 to 2026-09-30/);
  assert.match(refusals([row(), september({ period_start: '2026-09-03' })]), /no pay period covers 2026-09-01 to 2026-09-02/);
  assert.match(refusals([row(), september({ period_start: '2026-08-31' })]), /two pay periods both cover 2026-08-31/);
  assert.match(refusals([row(), september(), september()]), /row 4: is the same payment as row 3/);
});

test('a long employment needs the twelve months before the switch date', () => {
  const long = [employment('2020-01-01')];
  const year = (from: string) => row({ start: '2020-01-01', period_start: from, period_end: '2026-09-30', earned_on: '2026-09-30' });
  assert.equal(refusals([year('2025-10-01')], long), '');
  assert.match(refusals([year('2025-10-02')], long), /no pay period covers 2025-10-01 to 2025-10-01/);
});

test('a gap before the twelve months is no gap, and a long-ended employment needs no later pay', () => {
  const older = row({ start: '2020-01-01', period_start: '2020-01-01', period_end: '2020-01-31', earned_on: '2020-01-31' });
  const year = row({ start: '2020-01-01', period_start: '2025-10-01', period_end: '2026-09-30', earned_on: '2026-09-30' });
  assert.equal(refusals([older, year], [employment('2020-01-01')]), '');
  assert.equal(refusals([older], [employment('2020-01-01', '2020-01-31')]), '');
});

test('an ended employment needs no pay after its end', () => {
  assert.equal(refusals([row()], [employment('2026-08-01', '2026-08-31')]), '');
});

test('dates outside the employment, the switch date or today are refused', () => {
  assert.match(refusals([september({ period_end: '2026-10-01' })]), /row 2, period_end: is on or after the switch date/);
  assert.match(refusals([row({ period_start: '2026-07-01', earned_on: '2026-07-31' })]), /earned_on: is before the employment starts/);
  assert.match(
    refusals([row({ period_start: '2026-07-01', period_end: '2026-07-31', earned_on: '2026-07-31' })]),
    /period_end: is before the employment starts/,
  );
  assert.match(refusals([row(), september()], [employment('2026-08-01', '2026-08-31')]), /row 3, period_start: is after the employment ends/);
  assert.match(
    refusals([row(), september()], [employment('2026-08-01', '2026-09-15')]),
    /row 3, earned_on: is after the employment ends/,
  );
  assert.match(refusals([row({ period_end: '2026-12-02' })]), /period_end: is after today/);
  const early = planOpeningPay([], { switchesOn, today: parseDate('2026-09-29') }, { switchesOn: null, payments: [] }, []);
  assert.match('refused' in early ? early.refused.join() : '', /at most tomorrow/);
  const eve = planOpeningPay([], { switchesOn, today: parseDate('2026-09-30') }, { switchesOn: null, payments: [] }, []);
  assert.deepEqual(eve, { writes: [], unchanged: 0 });
  assert.match(refusals([row({ earned_on: '2026-09-01' })]), /earned_on: is outside the pay period/);
  assert.match(refusals([row({ period_end: '2026-07-31' })]), /period_end: is before period_start/);
});

test('cells that say something else are refused', () => {
  const said = refusals([row({ kind: 'bonus', amount: '-1', contractual: 'y', regular: 'true' })]);
  for (const column of ['kind', 'amount', 'contractual', 'regular']) assert.match(said, new RegExp(`row 2, ${column}: `));
  assert.match(refusals([row({ amount: '10000000' })]), /is at most 9999999.99/);
  assert.equal(refusals([row({ amount: '9999999.99' }), september()]), '');
  assert.match(refusals(Array.from({ length: 2001 }, () => row())), /between 1 and 2000 payments/);
  assert.match(refusals([row({ role: 'Chef' })]), /names no employment/);
});

test('the pay on record is left as it is, and another is refused', () => {
  const onRecord = [stored(), storedSeptember];
  assert.deepEqual(planned([september(), row()], [employment()], onRecord), { writes: [], unchanged: 2 });
  assert.match(refusals([row(), september({ amount: '1' })], [employment()], onRecord), /on record says otherwise/);
  assert.match(refusals([row()], [employment()], onRecord), /on record says otherwise/);
  assert.match(
    refusals([row(), september()], [employment()], [], parseDate('2026-09-01')),
    /the switch date on record is 2026-09-01/,
  );
});
