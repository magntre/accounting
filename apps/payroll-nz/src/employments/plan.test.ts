import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { employmentColumns, readEmployments } from './file.ts';
import { planEmployments, type Stored } from './plan.ts';

const file = (...rows: string[]) => [employmentColumns.join(), ...rows].join('\n');
const people = new Map([
  ['E1', { id: 'p1', born: '1990-05-05' }],
  ['E2', { id: 'p2', born: '1990-05-05' }],
]);

function planned(rows: string[], stored: Stored[] = []) {
  const read = readEmployments(file(...rows));
  if ('refused' in read) return read;
  let ids = 0;
  return planEmployments(read.values, stored, people, () => `n${(ids += 1)}`);
}
const refusals = (rows: string[], stored?: Stored[]) => {
  const plan = planned(rows, stored);
  return 'refused' in plan ? plan.refused.join('\n') : '';
};
const kinds = (rows: string[], stored?: Stored[]) => {
  const plan = planned(rows, stored);
  assert.ok('writes' in plan, refusals(rows, stored));
  return [plan.writes.map(({ kind }) => kind), plan.unchanged];
};

const open: Stored = {
  id: 'm1',
  employee: 'E1',
  role: 'Cook',
  starts: parseDate('2024-01-08'),
  ends: null,
  endReason: null,
  continuesId: null,
};
const ended: Stored = { ...open, ends: parseDate('2025-03-31'), endReason: 'resigned' };

test('employments are added, ended once, and left alone when the file says the same', () => {
  assert.deepEqual(kinds(['E1,Cook,2024-01-08,none,none,none,none']), [['add'], 0]);
  assert.deepEqual(kinds(['E1,Cook,2024-01-08,none,none,none,none'], [open]), [[], 1]);
  assert.deepEqual(kinds(['E1,Cook,2024-01-08,2025-03-31,resigned,none,none'], [open]), [['end'], 0]);
  assert.deepEqual(kinds(['E1,Cook,2024-01-08,2025-03-31,resigned,none,none'], [ended]), [[], 1]);
  for (const row of ['E1,Cook,2024-01-08,none,none,none,none', 'E1,Cook,2024-01-08,2025-04-30,resigned,none,none']) {
    assert.match(refusals([row], [ended]), /row 2, end: differs from the end on record/, row);
  }
});

test('one role never overlaps itself, and two roles may run together', () => {
  assert.deepEqual(kinds(['E1,Driver,2024-06-01,none,none,none,none'], [open]), [['add'], 0]);
  assert.deepEqual(kinds(['E2,Cook,2024-06-01,none,none,none,none'], [open]), [['add'], 0]);
  assert.match(refusals(['E1,Cook,2024-06-01,none,none,none,none'], [open]), /row 2, start: overlaps/);
  assert.match(refusals(['E1,Cook,2023-01-01,2024-01-08,left,none,none'], [open]), /row 2, start: overlaps/);
  const twice = ['E1,Cook,2023-01-01,2023-06-30,left,none,none', 'E1,Cook,2023-06-30,none,none,none,none'];
  assert.match(refusals(twice), /row 3, start: overlaps/);
});

test('an employment continues only the one that ended before it, in the file or on record', () => {
  const plan = planned(['E1,Chef,2025-04-01,none,none,Cook,2024-01-08'], [ended]);
  assert.ok('writes' in plan);
  assert.equal(plan.writes[0]!.employment.continuesId, 'm1');
  const together = ['E1,Chef,2025-04-01,none,none,Cook,2024-01-08', 'E1,Cook,2024-01-08,2025-03-31,resigned,none,none'];
  assert.deepEqual(kinds(together), [['add', 'add'], 0]);
  assert.match(refusals(['E1,Chef,2025-04-01,none,none,Cook,2024-01-08'], [open]), /row 2, continues_start: /);
  assert.match(refusals(['E1,Chef,2025-03-31,none,none,Cook,2024-01-08'], [ended]), /row 2, continues_start: /);
});

test('a role is one role however it is cased or spaced, and an employment is continued once', () => {
  for (const role of ['cook', 'COOK', 'Co\u006fk  ']) {
    const refused = refusals([`E1,${role},2024-06-01,none,none,none,none`], [open]);
    assert.match(refused, /row 2, (start: overlaps|role: is written differently)/, role);
  }
  const head: Stored = { ...open, role: 'Head Cook' };
  for (const role of ['Head  Cook', '\uff28ead Cook']) {
    const refused = refusals([`E1,${role},2024-06-01,none,none,none,none`], [head]);
    assert.match(refused, /row 2, role: is written differently/, role);
  }
  assert.match(refusals(['E1,cook,2025-04-01,none,none,none,none'], [ended]), /^row 2, role: is written differently/);
  const twice = ['E1,Chef,2025-04-01,none,none,Cook,2024-01-08', 'E1,Baker,2025-04-01,none,none,Cook,2024-01-08'];
  assert.match(refusals(twice, [ended]), /^row 3, continues_start: names an employment that another/);
  assert.match(refusals(['E1,Chef,2025-04-01,none,none,cook,2024-01-08'], [ended]), /^row 2, continues_start: /);
});

test('an employment is listed once, and a continuation on record stays', () => {
  for (const second of ['none,none', '2025-03-31,resigned']) {
    const twice = ['E1,Cook,2024-01-08,none,none,none,none', `E1,Cook,2024-01-08,${second},none,none`];
    assert.match(refusals(twice), /^row 3, start: is the employment already in row 2/, second);
  }
  const chef: Stored = { ...open, id: 'm2', role: 'Chef', starts: parseDate('2025-04-01'), continuesId: 'm1' };
  const rewritten = ['E1,Chef,2025-04-01,none,none,none,none'];
  assert.match(refusals(rewritten, [ended, chef]), /^row 2, continues_start: differs from the record$/);
});

test('of two employments that started together, the role says which is continued', () => {
  const driven: Stored = { ...ended, id: 'm2', role: 'Driver' };
  const plan = planned(['E1,Chef,2025-04-01,none,none,Driver,2024-01-08'], [ended, driven]);
  assert.ok('writes' in plan);
  assert.equal(plan.writes[0]!.employment.continuesId, 'm2');
});

test('each refusal names its row and column', () => {
  for (const [row, column] of [
    ['E3,Cook,2024-01-08,none,none,none,none', 'employee'],
    ['E1,Cook,1990-05-04,none,none,none,none', 'start'],
    ['E1,Cook,2024-13-01,none,none,none,none', 'start'],
    ['E1,Cook,2024-01-08,2024-01-07,left,none,none', 'end'],
    ['E1,Cook,2024-01-08,soon,left,none,none', 'end'],
    ['E1,Cook,2024-01-08,2024-02-01,none,none,none', 'end_reason'],
    ['E1,Cook,2024-01-08,none,left,none,none', 'end_reason'],
    ['E1,=1,2024-01-08,none,none,none,none', 'role'],
    ['E1,Cook,2024-01-08,2024-02-01,paid to 12345678,none,none', 'end_reason'],
    ['E1,Cook,2024-01-08,none,none,none,yes', 'continues_start'],
    ['E1,Cook,2024-01-08,none,none,Chef,none', 'continues_start'],
    ['E1,,2024-01-08,none,none,none,none', 'role'],
    [`E1,${'a'.repeat(101)},2024-01-08,none,none,none,none`, 'role'],
    [`E1,Cook,2024-01-08,2024-02-01,${'a'.repeat(201)},none,none`, 'end_reason'],
  ]) {
    assert.match(refusals([row!]), new RegExp(`^row 2, ${column}: `), row);
  }
});

test('an end recorded by mistake or on the wrong day is put right only as a correction', () => {
  const later = 'E1,Cook,2024-01-08,2025-04-30,resigned,none,none';
  const running = 'E1,Cook,2024-01-08,none,none,none,none';
  for (const row of [later, running]) {
    const read = readEmployments(file(row));
    assert.ok('values' in read);
    const plan = planEmployments(read.values, [ended], people, () => 'n1', { correct: true });
    assert.ok('writes' in plan);
    assert.deepEqual(
      plan.writes.map(({ kind, was, employment }) => [kind, was?.ends, employment.ends]),
      [['end', '2025-03-31', row === later ? '2025-04-30' : null]],
    );
  }
  assert.match(refusals([later], [ended]), /set once/);
  assert.match(refusals([running], [ended]), /set once/);
  const follower: Stored = { ...open, id: 'm2', role: 'Chef', starts: parseDate('2025-04-01'), continuesId: 'm1' };
  const read = readEmployments(file(later));
  assert.ok('values' in read);
  const plan = planEmployments(read.values, [ended, follower], people, () => 'n1', { correct: true });
  assert.match('refused' in plan ? plan.refused.join() : '', /continues this one starts/);
  const earlier = readEmployments(file('E1,Cook,2024-01-08,2025-03-30,resigned,none,none'));
  assert.ok('values' in earlier);
  assert.ok('writes' in planEmployments(earlier.values, [ended, follower], people, () => 'n1', { correct: true }));
  const removed = readEmployments(file(running));
  assert.ok('values' in removed);
  assert.ok('refused' in planEmployments(removed.values, [ended, follower], people, () => 'n1', { correct: true }));
});
