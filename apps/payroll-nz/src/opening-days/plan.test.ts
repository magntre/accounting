import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { Stored as Employment } from '../employments/plan.ts';
import { openingDaysColumns, readOpeningDays } from './file.ts';
import { planOpeningDays, type Stored } from './plan.ts';

const employment: Employment = {
  id: 'm1',
  employee: 'E1',
  role: 'Cook',
  starts: parseDate('2026-08-03'),
  ends: parseDate('2026-08-28'),
  endReason: 'resigned',
  continuesId: null,
};
const periods = [{ employmentId: 'm1', start: parseDate('2026-08-01'), end: parseDate('2026-08-31') }];

const cells = { employee: 'E1', role: 'Cook', start: '2026-08-03', date: '2026-08-03', day: 'worked', hours: '7.5' };
const row = (changes: Partial<typeof cells> = {}) => openingDaysColumns.map((column) => ({ ...cells, ...changes })[column]).join();

function planned(rows: string[], days: Stored[] = [], paid = periods, employed = employment) {
  const read = readOpeningDays([openingDaysColumns.join(), ...rows].join('\n'));
  return 'refused' in read ? read : planOpeningDays(read.values, { days, periods: paid }, [employed]);
}
const refusals = (...of: Parameters<typeof planned>) => {
  const plan = planned(...of);
  return 'refused' in plan ? plan.refused : [];
};
const stored = (): Stored => {
  const read = readOpeningDays([openingDaysColumns.join(), row()].join('\n'));
  assert.ok('values' in read);
  const { row: _row, ...day } = read.values[0]!;
  return day;
};

test('days are written with their hours in seconds, and part days of two sorts make one day', () => {
  const plan = planned([row(), row({ day: 'paid-leave', hours: '16.5' }), row({ date: '2026-08-28' })]);
  assert.ok('writes' in plan);
  assert.deepEqual(
    plan.writes[0]!.days.map(({ day, workedSeconds }) => [day, workedSeconds]),
    [['worked', 27_000n], ['paid-leave', 59_400n], ['worked', 27_000n]],
  );
});

test('a day that cannot be read, or is not inside the employment and a pay period, is refused', () => {
  assert.deepEqual(refusals([row({ day: 'sick', hours: '0' })]), [
    'row 2, day: is one of worked, paid-leave',
    'row 2, hours: is more than 0 and at most 24, such as 7.5 or 7:20',
  ]);
  assert.deepEqual(refusals([row({ hours: '24.01' })]), ['row 2, hours: is more than 0 and at most 24, such as 7.5 or 7:20']);
  assert.deepEqual(refusals([row(), row({ hours: '1' })]), ['row 3, date: has a worked row already, row 2: add their hours together']);
  assert.deepEqual(refusals([row(), row({ day: 'paid-leave', hours: '16:31' })]), ['row 3, hours: make more than 24 in the day']);
  assert.deepEqual(refusals([row({ hours: '7.33' })]), ['row 2, hours: is not a whole minute: write 7:19 or 7:20']);
  assert.deepEqual(refusals([row({ hours: '24' })]), []);
  const firstWeek = [{ employmentId: 'm1', start: parseDate('2026-08-01'), end: parseDate('2026-08-07') }];
  assert.deepEqual(refusals([row({ date: '2026-08-07' })], [], firstWeek), []);
  const secondWeek = [{ employmentId: 'm1', start: parseDate('2026-08-08'), end: parseDate('2026-08-14') }];
  assert.deepEqual(refusals([row({ date: '2026-08-08' })], [], secondWeek), []);
  assert.match(refusals([row({ date: '2026-08-08' })], [], firstWeek)[0]!, /in no pay period/);
  assert.deepEqual(refusals([row({ date: '2026-08-02' })]), ['row 2, date: is before the employment starts']);
  assert.deepEqual(refusals([row({ date: '2026-08-29' })]), ['row 2, date: is after the employment ends']);
  assert.deepEqual(refusals([row()], [], []), [
    'row 2, date: is in no pay period on record for this employment: import its opening pay first',
  ]);
  assert.match(refusals([row({ role: 'Chef' })])[0]!, /names no employment/);
  assert.deepEqual(refusals([row({ date: '2026-08-29' })], [], periods, { ...employment, ends: null, endReason: null }), []);
});

test('the same days again are unchanged and different ones are refused', () => {
  assert.deepEqual(planned([row()], [stored()]), { writes: [], unchanged: 1 });
  assert.deepEqual(refusals([row({ hours: '8' })], [stored()]), [
    'row 2: the days of this employment on record say otherwise: correcting them is not built yet',
  ]);
});
