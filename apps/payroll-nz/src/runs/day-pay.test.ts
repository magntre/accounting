import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { nzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import { overtimeLately } from './annual-leave.ts';
import { daysWithoutOvertime } from './day-pay.ts';

test('leave not worked is noted when overtime was worked in the 28 days before it, not on the day or earlier', () => {
  const date = parseDate('2027-03-29');
  const noted = ({ hours = [] as object[], records = [] as object[], average = false, worked = false, said = undefined as bigint | undefined }) =>
    daysWithoutOvertime(
      { past: { records }, hours, answers: new Map([[date, { average, ...(said !== undefined && { overtimeHundredths: said }) }]]) } as never,
      [{ kind: 'leave', leave: 'public-holiday', takenOn: date, worked, minutes: 480n, amount: nzd(0n) }],
    );
  const hoursOn = (on: string, overtimeHundredths = 100n) => [{ date: parseDate(on), overtimeHundredths }];
  assert.deepEqual(noted({ hours: hoursOn('2027-03-01') }), [date]);
  assert.deepEqual(noted({ hours: hoursOn('2027-03-28') }), [date]);
  assert.deepEqual(noted({ hours: hoursOn('2027-02-28') }), []);
  assert.deepEqual(noted({ hours: hoursOn('2027-03-29') }), []);
  assert.deepEqual(noted({ hours: hoursOn('2027-03-28', 0n) }), []);
  assert.deepEqual(noted({ records: [{ date: parseDate('2027-03-15'), overtime: true }] }), [date]);
  assert.deepEqual(noted({ records: [{ date: parseDate('2027-03-15'), overtime: false }] }), []);
  assert.deepEqual(noted({ hours: hoursOn('2027-03-28'), average: true }), []);
  assert.deepEqual(noted({ hours: hoursOn('2027-03-28'), worked: true }), []);
  assert.deepEqual(noted({ hours: hoursOn('2027-03-28'), said: 0n }), []);
});

test('overtime said for a day not worked counts as recent overtime once a run has paid the day', () => {
  const date = parseDate('2027-03-26');
  const lately = (overtimeHundredths?: bigint, leaveDays = [date]) =>
    overtimeLately(
      { past: { records: [], runs: [{ leaveDays }] }, answers: new Map([date, parseDate('2027-02-26')].map((day) => [day, { working: true, overtimeHundredths }])) } as never,
      { from: parseDate('2027-03-22'), to: parseDate('2027-03-28') },
      28,
    );
  assert.equal(lately(100n), true);
  assert.equal(lately(100n, []), false);
  assert.equal(lately(100n, [parseDate('2027-02-26')]), false);
  assert.equal(lately(0n), false);
  assert.equal(lately(), false);
});
