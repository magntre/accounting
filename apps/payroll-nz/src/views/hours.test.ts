import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { Recorded } from '../hours/store.ts';
import { hoursPage, weekShown } from './hours.ts';
import type { Viewing } from './shared.ts';

const day = parseDate;
const chef = { id: 'e1', employee: 'E1', name: 'Mere', role: 'Chef', starts: day('2027-05-04'), ends: day('2027-05-31') };
const gone = { id: 'e2', employee: 'E2', name: 'Tama', role: 'Host', starts: day('2027-01-11'), ends: day('2027-05-02') };

const viewing: Viewing = {
  viewer: { user: 'c', role: 'clerk' },
  today: day('2027-05-06'),
  switchesOn: day('2027-05-05'),
  employments: [chef, gone],
  names: new Map([['c', 'Hana'], ['o', 'Ari']]),
  othersMayApprove: true,
};

const record: Recorded = {
  id: 'r1',
  employmentId: 'e1',
  employee: 'E1',
  role: 'Chef',
  date: day('2027-05-05'),
  ordinarySeconds: 28_800n,
  overtimeSeconds: 1800n,
  enteredBy: 'o',
  corrects: true,
  approvedBy: null,
  noOvertimeRate: false,
};

const records = [record, { ...record, id: 'r2', date: day('2027-05-06'), enteredBy: 'c', approvedBy: 'o' }];

const page = (change: Partial<Viewing> = {}) => hoursPage({ ...viewing, ...change, day: day('2027-05-09'), records });

test('a week runs from Monday to Sunday', () => {
  for (const within of ['2027-05-03', '2027-05-09']) {
    assert.deepEqual(weekShown(day(within)), { from: '2027-05-03', to: '2027-05-09', previous: '2027-04-26', next: '2027-05-10' });
  }
});

test('a row holds an employment’s week, and hours go in only where the rules would take them', () => {
  const { rows, mayApprove } = page();
  assert.deepEqual(rows.map(({ name }) => name), ['Mere']);
  const [row] = rows;
  assert.deepEqual(row!.cells.map(({ mayEnter }) => mayEnter), [false, false, true, true, false, false, false]);
  assert.deepEqual(row!.totals, { ordinarySeconds: 57_600n, overtimeSeconds: 3600n });
  assert.deepEqual(row!.cells[2]!.record, {
    id: 'r1',
    ordinarySeconds: 28_800n,
    overtimeSeconds: 1800n,
    corrects: true,
    enteredBy: 'Ari',
    approvedBy: null,
    mayApprove: false,
  });
  assert.equal(row!.cells[3]!.record!.approvedBy, 'Ari');
  assert.deepEqual(mayApprove, []);
});

test('an employment has a row in a week it touches by a day', () => {
  const rows = (starts: string, ends: string) =>
    hoursPage({ ...viewing, employments: [{ ...chef, starts: day(starts), ends: day(ends) }], day: day('2027-05-09'), records: [] }).rows.length;
  assert.equal(rows('2027-04-01', '2027-05-03'), 1);
  assert.equal(rows('2027-05-09', '2027-05-31'), 1);
  assert.equal(rows('2027-04-01', '2027-05-02'), 0);
  assert.equal(rows('2027-05-10', '2027-05-31'), 0);
});

test('hours left after a last day keep their row and may be changed, until taking them off is approved', () => {
  const ended = [{ ...chef, starts: day('2027-04-01'), ends: day('2027-05-02') }];
  const shown = (hours: typeof records) => hoursPage({ ...viewing, employments: ended, day: day('2027-05-09'), records: hours });
  assert.deepEqual(shown(records).rows[0]!.cells.map(({ mayEnter }) => mayEnter), [false, false, true, true, false, false, false]);
  const none = records.map((one) => ({ ...one, ordinarySeconds: 0n, overtimeSeconds: 0n }));
  const waiting = hoursPage({ ...viewing, viewer: { user: 'o', role: 'owner' as const }, employments: ended, day: day('2027-05-09'), records: none.map((one) => ({ ...one, approvedBy: null, enteredBy: 'c' })) });
  assert.deepEqual(waiting.rows[0]!.cells.filter(({ record }) => record).map(({ mayEnter }) => mayEnter), [true, true]);
  assert.equal(waiting.mayApprove.length, 2);
  assert.equal(shown(none.map((one) => ({ ...one, approvedBy: 'o' }))).rows.length, 0);
});

test('an owner approves what waits, their own entry only when nobody else can', () => {
  const owner = { user: 'o', role: 'owner' as const };
  assert.deepEqual(page({ viewer: owner }).mayApprove, []);
  assert.deepEqual(page({ viewer: owner, othersMayApprove: false }).mayApprove, ['r1']);
  assert.deepEqual(page({ viewer: { user: 'x', role: 'owner' } }).mayApprove, ['r1']);
});

test('a week tells an owner, and no clerk, whose overtime has no rate on its day', () => {
  const records_ = [{ ...record, noOvertimeRate: true }];
  const shown = (role: 'owner' | 'clerk') =>
    hoursPage({ ...viewing, viewer: { user: 'x', role }, day: day('2027-05-09'), records: records_ });
  const owner = shown('owner');
  assert.deepEqual([owner.unrated, owner.rows[0]!.cells[2]!.record!.noOvertimeRate], [['Mere (Chef)'], true]);
  const clerk = shown('clerk');
  assert.deepEqual(['unrated' in clerk, 'noOvertimeRate' in clerk.rows[0]!.cells[2]!.record!], [false, false]);
});

test('a week names the runs whose records changed, and whom', () => {
  const change = { employmentId: 'e1', hours: true, leave: false, rate: false, added: false };
  const runs = [{ id: 'r', from: '2027-05-03', to: '2027-05-09', approved: false, correction: null, inCorrection: false, changed: [change] }];
  const [shown] = hoursPage({ ...viewing, day: day('2027-05-09'), records, runs }).outOfDate;
  assert.deepEqual([shown!.id, shown!.changed.map(({ name, what }) => [name, what])], ['r', [['Mere', ['hours']]]]);
  const late = [{ ...runs[0]!, changed: [{ ...change, hours: false, added: true }] }];
  const [missed] = hoursPage({ ...viewing, day: day('2027-05-09'), records, runs: late }).outOfDate;
  assert.deepEqual(missed!.changed.map(({ what, added }) => [what, added]), [[[], true]]);
});
