import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approvable, entryOf, hoursProblem, readHours, showHours } from './hours.ts';

test('hundredths are shown as hours without loose zeros', () => {
  assert.deepEqual(['0', '750', '805', '2400', '5'].map(showHours), ['0', '7.5', '8.05', '24', '0.05']);
});

test('typed hours become hundredths, and nothing else is read', () => {
  assert.deepEqual(['', '8', ' 7.5 ', '.25', '8.', '24'].map(readHours), ['0', '800', '750', '25', '800', '2400']);
  for (const typed of ['24.01', '100', '7,5', '-1', '1.234', '.', 'eight', '1e1']) {
    assert.equal(readHours(typed), undefined, typed);
  }
});

test('an entry for a day with hours corrects them', () => {
  const cell = { date: '2026-12-21', record: undefined };
  assert.deepEqual(entryOf('e', cell, '8', ''), { employmentId: 'e', date: '2026-12-21', ordinaryHundredths: '800', overtimeHundredths: '0' });
  const record = { id: 'r' } as Parameters<typeof entryOf>[1]['record'];
  assert.equal(entryOf('e', { ...cell, record }, '0', '0')?.replaces, 'r');
  assert.equal(entryOf('e', cell, '8', 'x'), undefined);
});

test('a refusal is told by its reason, then by its code, then by its reference', () => {
  const problem = (code: string, details: string[] = [], requestId = '') => hoursProblem({ code, details: details.map((one) => ({ code: one })), requestId });
  assert.match(problem('refused', ['own_entry']), /Another owner/);
  assert.match(problem('unreachable'), /not answering/);
  assert.equal(problem('constructor'), 'That did not work. Try again.');
  assert.equal(problem('internal', [], 'r1'), 'That did not work. Try again. Reference: r1');
});

test('one approval sends no more than the server takes', () => {
  assert.equal(approvable(Array.from({ length: 501 }, String)).length, 500);
  assert.deepEqual(approvable(['a', 'b']), ['a', 'b']);
});
