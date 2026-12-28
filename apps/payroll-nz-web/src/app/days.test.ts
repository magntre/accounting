import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approvable, dayProblem, readHours, showHours, standing, unreadHours } from './days.ts';

test('time is shown as decimal hours where that is exact, and as hours and minutes where it is not', () => {
  assert.deepEqual(['0', '27000', '28980', '86400', '180', '26400', '60', '26388'].map(showHours), ['0', '7.5', '8.05', '24', '0.05', '7:20', '0:01', '7.33']);
});

test('typed hours become seconds of whole minutes, and nothing else is read', () => {
  assert.deepEqual(['', '8', ' 7.5 ', '.25', '8.', '24', '7:20', '0:01', '24:00'].map(readHours), ['0', '28800', '27000', '900', '28800', '86400', '26400', '60', '86400']);
  for (const typed of ['24.01', '24:01', '7:60', '7:5', '100', '7,5', '-1', '1.234', '.', 'eight', '1e1', '7.33']) {
    assert.equal(readHours(typed), undefined, typed);
  }
});

test('hours that are no whole minute are not rounded: the two near times are offered', () => {
  assert.equal(unreadHours('8', '7.33'), '7.33 hours is not a whole minute. Type 7:19 or 7:20.');
  assert.equal(unreadHours('0.01'), '0.01 hours is not a whole minute. Type 0:00 or 0:01.');
  assert.match(unreadHours('eight'), /such as 7\.5 or 7:20/);
});

test('a refusal is told by its reason, then by its code, then by its reference', () => {
  const problem = (code: string, details: string[] = [], requestId = '') => dayProblem('leave', { code, details: details.map((one) => ({ code: one })), requestId });
  assert.match(problem('refused', ['own_entry']), /Another owner/);
  assert.match(problem('refused', ['already_entered']), /has leave already/);
  assert.match(problem('unreachable'), /not answering/);
  assert.equal(problem('constructor'), 'That did not work. Try again.');
  assert.equal(problem('internal', [], 'r1'), 'That did not work. Try again. Reference: r1');
});

test('an entry that waits says whether it corrects an earlier one', () => {
  assert.equal(standing({ approvedBy: null, corrects: false }), 'Waiting');
  assert.equal(standing({ approvedBy: null, corrects: true }), 'Correction waiting');
  assert.equal(standing({ approvedBy: 'Kim', corrects: true }), 'Approved');
});

test('one approval sends no more than the server takes', () => {
  assert.equal(approvable(Array.from({ length: 501 }, String)).length, 500);
  assert.deepEqual(approvable(['a', 'b']), ['a', 'b']);
});
