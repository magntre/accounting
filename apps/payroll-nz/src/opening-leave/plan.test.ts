import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { Stored as Employment } from '../employments/plan.ts';
import { openingLeaveColumns, readOpeningLeave } from './file.ts';
import { planOpeningLeave, type Stored } from './plan.ts';

const switchesOn = parseDate('2026-10-01');
const employment = (starts = '2024-03-04', ends: string | null = null): Employment => ({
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
  start: '2024-03-04',
  annual_since: '2026-03-04',
  annual_moved: 'none',
  annual_days: '12.5',
  advance_days: 'none',
  cashed_up_days: '5',
  sick_since: '2026-09-04',
  sick_moved: 'none',
  sick_days: 'all-taken',
  alternative_days: '1',
  unpaid_weeks_agreed: 'none',
  unpaid_weeks_other: '2',
};
const fresh = {
  start: '2026-08-03',
  annual_since: 'none',
  annual_days: 'none',
  cashed_up_days: 'none',
  sick_since: 'none',
  sick_days: 'none',
};
const row = (changes: Partial<typeof cells> = {}) => openingLeaveColumns.map((column) => ({ ...cells, ...changes })[column]).join();

function read(rows: string[]) {
  return readOpeningLeave([openingLeaveColumns.join(), ...rows].join('\n'));
}
function planned(rows: string[], employed = employment(), records: Stored[] = [], on: typeof switchesOn | null = switchesOn) {
  const file = read(rows);
  return 'refused' in file ? file : planOpeningLeave(file.values, { switchesOn: on, records }, [employed]);
}
const refusals = (...of: Parameters<typeof planned>) => {
  const plan = planned(...of);
  return 'refused' in plan ? plan.refused : [];
};

test('a record is read, with all taken as nothing left and none as nothing', () => {
  const plan = planned([row()]);
  assert.ok('writes' in plan);
  const { leave } = plan.writes[0]!;
  assert.deepEqual(
    [leave.annualHundredths, leave.sickHundredths, leave.advanceHundredths, leave.unpaidWeeksOther],
    [1250n, 0n, 0n, 2n],
  );
  assert.deepEqual(refusals([row(fresh)], employment('2026-08-03')), []);
});

test('a cell that says neither a value nor its none word is refused', () => {
  assert.deepEqual(refusals([row({ annual_days: 'none', sick_days: '0', unpaid_weeks_other: '53' })]), [
    'row 2, annual_days: is none when annual_since is, and only then',
    'row 2, sick_days: is all-taken, or more than 0 and at most 999 with at most two decimals',
    'row 2, unpaid_weeks_other: is none, or whole weeks from 1 to 52',
  ]);
});

test('an entitlement date that is not the one the start date gives needs a reason', () => {
  assert.deepEqual(refusals([row({ annual_since: '2025-03-04' })]), [
    'row 2, annual_since: is 2026-03-04 by the start date: give that, or say in annual_moved why it differs',
  ]);
  assert.deepEqual(refusals([row({ annual_since: '2026-04-01', annual_moved: 'closedown' })]), []);
  assert.deepEqual(refusals([row({ sick_since: 'none', sick_days: 'none' })]), [
    'row 2, sick_since: is none, but more than one entitlement was due by 2026-09-04: give the date of the last',
  ]);
  assert.deepEqual(refusals([row({ annual_since: '2026-10-01', annual_moved: 'closedown' })]), [
    'row 2, annual_since: is not a day of the employment before the switch date',
  ]);
  const ended = { annual_since: '2025-03-04', sick_since: '2025-09-04' };
  assert.deepEqual(refusals([row(ended)], employment('2024-03-04', '2026-03-03')), []);
});

test('a leap day starter is due on the leap day again in a leap year', () => {
  const leap = { start: '2024-02-29', annual_since: '2028-02-29', sick_since: '2027-08-29' };
  assert.deepEqual(refusals([row(leap)], employment('2024-02-29'), [], parseDate('2028-06-01')), []);
});

test('a reason may postpone the first entitlement and no later one', () => {
  const none = { annual_since: 'none', annual_days: 'none', cashed_up_days: 'none', annual_moved: 'unpaid leave' };
  assert.deepEqual(refusals([row({ ...none, start: '2025-09-01', sick_since: '2026-03-01' })], employment('2025-09-01')), []);
  assert.deepEqual(refusals([row({ ...none, start: '2023-03-04' })], employment('2023-03-04')), [
    'row 2, annual_since: is none, but more than one entitlement was due by 2026-03-04: give the date of the last',
  ]);
});

test('an employment that continues another counts from the first start', () => {
  const first = { ...employment('2023-05-01', '2025-04-30'), id: 'm0' };
  const second = { ...employment('2025-05-01'), continuesId: 'm0' };
  const planFor = (changes: Parameters<typeof row>[0]) => {
    const file = read([row({ start: '2025-05-01', annual_since: '2026-05-01', sick_since: '2025-11-01', ...changes })]);
    assert.ok('values' in file);
    const plan = planOpeningLeave(file.values, { switchesOn, records: [] }, [first, second]);
    return 'refused' in plan ? plan.refused : [];
  };
  assert.deepEqual(planFor({}), []);
  assert.deepEqual(planFor({ annual_since: 'none', annual_days: 'none', cashed_up_days: 'none', annual_moved: 'unpaid leave' }), [
    'row 2, annual_since: is none, but more than one entitlement was due by 2026-05-01: give the date of the last',
  ]);
});

test('an entitlement on the switch date is not yet due, and a short month ends a period', () => {
  const later = { annual_since: '2025-10-01', sick_since: '2026-04-01' };
  assert.deepEqual(refusals([row({ ...later, start: '2024-10-01' })], employment('2024-10-01')), []);
  const short = { start: '2025-08-31', annual_since: '2026-08-31', sick_since: '2026-03-01' };
  assert.deepEqual(refusals([row(short)], employment('2025-08-31')), []);
});

test('days and dates outside their range are refused', () => {
  const days = 'is none, or more than 0 and at most 999 with at most two decimals';
  assert.deepEqual(refusals([row({ annual_days: '-1', advance_days: '1000', alternative_days: '1.234' })]), [
    'row 2, annual_days: is all-taken, or more than 0 and at most 999 with at most two decimals',
    `row 2, advance_days: ${days}`,
    `row 2, alternative_days: ${days}`,
  ]);
  assert.deepEqual(refusals([row({ annual_since: '2024-03-03', annual_moved: 'closedown' })]), [
    'row 2, annual_since: is not a day of the employment before the switch date',
  ]);
});

test('the employment, the switch date and the record on file decide the rest', () => {
  assert.match(refusals([row()], employment(), [], null)[0]!, /import the opening pay first/);
  assert.match(refusals([row({ role: 'Chef' })])[0]!, /names no employment/);
  assert.deepEqual(refusals([row(), row()]), ['row 3: names the same employment as row 2']);
  assert.match(refusals([row({ ...fresh, start: '2026-10-01' })], employment('2026-10-01'))[0]!, /no leave to bring over/);
  assert.deepEqual(refusals([row({ ...fresh, cashed_up_days: '1' })], employment('2026-08-03')), [
    'row 2, cashed_up_days: needs an entitlement: annual_since is none',
  ]);
  const file = read([row()]);
  assert.ok('values' in file);
  const { row: _row, ...record } = file.values[0]!;
  assert.deepEqual(planned([row()], employment(), [record]), { writes: [], unchanged: 1 });
  assert.match(refusals([row({ alternative_days: '2' })], employment(), [record])[0]!, /says otherwise/);
});
