import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { Stored as Employment } from '../employments/plan.ts';
import { readTerms, termsColumns } from './file.ts';
import { planTerms, type Stored } from './plan.ts';

const today = parseDate('2026-12-01');
const employment = (role: string, ends: string | null = null): Employment => ({
  id: `m-${role}`,
  employee: 'E1',
  role,
  starts: parseDate('2026-04-01'),
  ends: ends === null ? null : parseDate(ends),
  endReason: ends === null ? null : 'resigned',
  continuesId: null,
});

function planned(rows: string[], stored: Stored[] = [], employments = [employment('Cook')], include = false, correct = false) {
  const read = readTerms([termsColumns.join(), ...rows].join('\n'), today);
  return 'refused' in read ? read : planTerms(read.values, stored, employments, { include, correct });
}
const refusals = (rows: string[], stored?: Stored[], employments?: Employment[]) => {
  const plan = planned(rows, stored, employments);
  return 'refused' in plan ? plan.refused.join('\n') : '';
};
const written = (rows: string[], stored?: Stored[], employments?: Employment[], include?: boolean) => {
  const plan = planned(rows, stored, employments, include);
  assert.ok('writes' in plan, refusals(rows, stored, employments));
  return plan;
};

const cells = {
  employee: 'E1',
  role: 'Cook',
  start: '2026-04-01',
  dated: '2026-04-01',
  pay_fixed_by: 'hour-or-piece',
  rate: '25.5',
  rate_per: 'hour',
  overtime_rate: 'none',
  pay_cycle: 'fortnightly',
  work_pattern: 'fri=4.50  mon=8',
  week_days: '1.5',
  day_hours: '8',
  agreed_by: 'both',
  agreed_on: '2026-03-20',
  holiday_region: 'otago',
};
const row = (changes: Partial<typeof cells> = {}) => termsColumns.map((column) => ({ ...cells, ...changes })[column]).join();
const recorded: Stored = {
  employee: 'E1',
  role: 'Cook',
  starts: parseDate('2026-04-01'),
  dated: parseDate('2026-04-01'),
  payFixedBy: 'hour-or-piece',
  rateCents: 2550n,
  ratePer: 'hour',
  overtimeRateCents: null,
  payCycle: 'fortnightly',
  workPattern: 'mon=8 fri=4.5',
  weekDays: 150n,
  daySeconds: 28_800n,
  agreedBy: 'both',
  agreedOn: parseDate('2026-03-20'),
  holidayRegion: 'otago',
  revision: 1,
  paid: false,
};

test('terms are added once, to the employment they name', () => {
  const [write] = written([row()]).writes;
  const { revision, paid: _, ...given } = recorded;
  assert.deepEqual(write, { employmentId: 'm-Cook', revision, terms: { row: 2, ...given } });
  assert.deepEqual(written([row()], [recorded]), { writes: [], unchanged: 1, held: [] });
  assert.equal(written([row({ dated: '2027-04-01', rate: '26' })], [recorded]).writes.length, 1);
});

test('what was not agreed is written as none and a salary has no hourly rate', () => {
  const open = row({
    pay_fixed_by: 'other',
    rate: '60000',
    rate_per: 'year',
    work_pattern: 'not-specified',
    week_days: 'none',
    day_hours: 'none',
    agreed_by: 'none',
    agreed_on: 'none',
  });
  const [write] = written([open], [], undefined, true).writes;
  const { weekDays, daySeconds, agreedBy, agreedOn } = write!.terms;
  assert.deepEqual([weekDays, daySeconds, agreedBy, agreedOn], [null, null, null, null]);
});

test('terms not by the hour are held back by row unless asked for, so that the rest of the file goes in', () => {
  const salary = { role: 'Baker', pay_fixed_by: 'other', rate: '60000', rate_per: 'year' };
  const plan = written([row(), row(salary)], [], [employment('Cook'), employment('Baker')]);
  assert.deepEqual(plan.writes.map(({ terms }) => terms.role), ['Cook']);
  assert.deepEqual(plan.held, ['row 3: E1 as Baker is not paid by the hour and cannot be paid here yet, so these terms were not imported']);
});

test('a change from hourly pay to other pay goes in, so that the hourly rate does not carry on', () => {
  const later = row({ dated: '2027-04-01', pay_fixed_by: 'other', rate: '60000', rate_per: 'year' });
  for (const [plan, writes] of [[written([later], [recorded]), 1], [written([row(), later]), 2]] as const) {
    assert.deepEqual([plan.held, plan.writes.length], [[], writes]);
  }
});

test('the largest rate and an agreement made today are taken', () => {
  const [write] = written([row({ rate: '9999999.99', agreed_on: '2026-12-01' })]).writes;
  assert.equal(write!.terms.rateCents, 999_999_999n);
});

test('anything that differs from the record is refused', () => {
  const changes: Partial<typeof cells>[] = [
    { rate: '26' },
    { pay_fixed_by: 'day', rate_per: 'day' },
    { pay_cycle: 'weekly' },
    { work_pattern: 'mon=8' },
    { week_days: '2' },
    { day_hours: '7' },
    { agreed_by: 'employer' },
    { agreed_on: '2026-03-21' },
    { holiday_region: 'nelson' },
  ];
  for (const change of changes) {
    assert.match(refusals([row(change)], [recorded]), /say otherwise\. If those on record are wrong, import with --corrections include/, JSON.stringify(change));
  }
});

test('wrong terms are corrected by the next revision of that date, when asked for and nothing is paid on them', () => {
  const corrected = (stored: Stored) => planned([row({ rate: '26' })], [stored], undefined, false, true);
  const plan = corrected({ ...recorded, revision: 2 });
  assert.ok('writes' in plan);
  assert.deepEqual(plan.writes.map(({ revision, terms }) => [revision, terms.rateCents]), [[3, 2600n]]);
  assert.match(JSON.stringify(corrected({ ...recorded, paid: true })), /approved run was worked out on, so they cannot be corrected/);
  assert.deepEqual(planned([row()], [{ ...recorded, paid: true }], undefined, false, true), { writes: [], unchanged: 1, held: [] });
});

test('an agreed day is stated in whole minutes', () => {
  assert.equal(written([row({ day_hours: '7:20' })]).writes[0]!.terms.daySeconds, 26_400n);
  assert.equal(written([row({ day_hours: '7.5' })]).writes[0]!.terms.daySeconds, 27_000n);
  assert.match(refusals([row({ day_hours: '7.33' })]), /day_hours: is none, or .* in whole minutes/);
});

test('a cell that cannot be taken is refused by its row and column', () => {
  const cases: [Partial<typeof cells>, RegExp][] = [
    [{ pay_fixed_by: 'piece' }, /row 2, pay_fixed_by: is one of/],
    [{ rate: '0' }, /rate: is more than 0/],
    [{ rate: '10000000' }, /rate: is more than 0/],
    [{ rate: '1.005' }, /row 2, rate:/],
    [{ rate_per: 'week' }, /rate_per: is hour when/],
    [{ pay_fixed_by: 'week' }, /rate_per: is hour when/],
    [{ pay_cycle: 'daily' }, /pay_cycle: is one of/],
    [{ overtime_rate: '0' }, /overtime_rate: is more than 0/],
    [{ rate_per: 'week', pay_fixed_by: 'week', overtime_rate: '30' }, /overtime_rate: is none unless rate_per is hour/],
    [{ work_pattern: 'mon' }, /work_pattern: is not-specified/],
    [{ work_pattern: 'mon=25' }, /work_pattern/],
    [{ work_pattern: 'mon=8 mon=8' }, /work_pattern/],
    [{ work_pattern: 'monday=8' }, /work_pattern/],
    [{ week_days: '7.5' }, /week_days: is none, or/],
    [{ day_hours: '0' }, /day_hours: is none, or/],
    [{ agreed_by: 'none' }, /agreed_by: is given with/],
    [{ week_days: 'none', day_hours: 'none' }, /agreed_on: is given with/],
    [{ agreed_on: '2026-12-02' }, /agreed_on: is after today/],
    [{ holiday_region: 'northland' }, /holiday_region: is one of/],
  ];
  for (const [change, expected] of cases) assert.match(refusals([row(change)]), expected, JSON.stringify(change));
});

test('terms belong to an employment on record, dated inside it', () => {
  assert.match(refusals([row({ role: 'cook' })]), /names no employment/);
  assert.match(refusals([row({ dated: '2026-03-31' })]), /dated: is before the employment starts/);
  const ended = [employment('Cook', '2026-06-30')];
  assert.match(refusals([row({ dated: '2026-07-01' })], [], ended), /dated: is after the employment ends/);
  assert.equal(written([row({ dated: '2026-06-30' })], [], ended).writes.length, 1);
  assert.equal(written([row()], [recorded], [employment('Cook', '2026-04-30')]).unchanged, 1);
  assert.match(refusals([row(), row({ rate: '30' })]), /row 3, dated: is the date of the terms in row 2/);
});
