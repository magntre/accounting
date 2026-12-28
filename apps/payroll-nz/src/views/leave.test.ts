import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { Recorded } from '../leave-days/rules.ts';
import { leavePage, periodShown } from './leave.ts';
import type { Viewing } from './shared.ts';

const day = parseDate;
const chef = { id: 'e1', employee: 'E1', name: 'Mere', role: 'Chef', starts: day('2027-01-11'), ends: null };

const viewing: Viewing = {
  viewer: { user: 'c', role: 'clerk' },
  today: day('2027-05-06'),
  switchesOn: day('2027-04-01'),
  employments: [chef, { ...chef, id: 'e2', ends: day('2027-05-02') }],
  names: new Map([['c', 'Hana'], ['o', 'Ari']]),
  othersMayApprove: true,
};

const listed = { employmentId: 'e1', employee: 'E1', role: 'Chef', date: day('2027-05-10') };
const annual: Recorded = { ...listed, id: 'r1', kind: 'annual', takenSeconds: 28_800n, enteredBy: 'c', corrects: false, approvedBy: null };
const hidden: Recorded = { ...listed, id: 'r2', kind: 'for-owner' };
const violence: Recorded = { ...annual, id: 'r3', kind: 'family-violence', enteredBy: 'o' };

const page = (records: readonly Recorded[], change: Partial<Viewing> = {}) =>
  leavePage({ ...viewing, ...change, day: day('2027-05-05'), records, runs: [] });

test('leave is shown eight weeks at a time from a Monday', () => {
  assert.deepEqual(periodShown(day('2027-05-05')), { from: '2027-05-03', to: '2027-06-27', previous: '2027-03-08', next: '2027-06-28' });
});

test('a clerk is offered no sensitive leave, and can do nothing with leave kept for an owner', () => {
  const { entries, entry, mayApprove } = page([annual, hidden]);
  assert.deepEqual(entries.map(({ name, mayCorrect, leave }) => [name, mayCorrect, leave?.kind]), [
    ['Mere', true, 'annual'],
    ['Mere', false, undefined],
  ]);
  assert.equal(entries[0]!.leave!.enteredBy, 'Hana');
  assert.equal(entry!.kinds.includes('family-violence'), false);
  assert.deepEqual(entry!.employments.map(({ id }) => id), ['e1']);
  assert.deepEqual(mayApprove, []);
});

test('an owner is offered every kind and approves what waits', () => {
  const { entry, mayApprove } = page([annual, violence], { viewer: { user: 'x', role: 'owner' } });
  assert.equal(entry!.kinds.includes('family-violence'), true);
  assert.deepEqual(mayApprove, ['r1', 'r3']);
});

test('nothing is entered or corrected before the switch', () => {
  const past = page([annual], { switchesOn: day('2027-07-01') });
  assert.equal(past.entry, undefined);
  assert.equal(past.entries[0]!.mayCorrect, false);
  const spanning = page([{ ...annual, date: day('2027-05-04') }, annual], { switchesOn: day('2027-05-05') });
  assert.equal(spanning.entry!.earliest, '2027-05-05');
  assert.deepEqual(spanning.entries.map(({ mayCorrect }) => mayCorrect), [false, true]);
});

test('only the period’s leave is shown, sensitive leave never to a clerk, and an owner’s own waits for another', () => {
  const owner = { user: 'o', role: 'owner' as const };
  assert.deepEqual(page([violence], { viewer: owner }).mayApprove, []);
  assert.deepEqual(page([violence], { viewer: owner, othersMayApprove: false }).mayApprove, ['r3']);
  assert.equal(page([violence]).entries[0]!.leave, undefined);
  assert.deepEqual(page([{ ...annual, date: day('2027-05-02') }, { ...annual, date: day('2027-06-28') }]).entries, []);
});

test('leave names the runs whose records changed, and whom', () => {
  const employmentId = viewing.employments[0]!.id;
  const changed = [{ employmentId, hours: false, leave: true, rate: false, added: false }];
  const runs = [{ id: 'r', from: '2027-05-03', to: '2027-05-09', approved: true, correction: null, inCorrection: false, changed }];
  const [shown] = leavePage({ ...viewing, day: day('2027-05-05'), records: [], runs }).outOfDate;
  assert.deepEqual([shown!.id, shown!.changed.map(({ what }) => what)], ['r', [['leave']]]);
});
