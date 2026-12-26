import assert from 'node:assert/strict';
import { test } from 'node:test';
import { entryOf } from './hours.ts';

test('an entry for a day with hours corrects them', () => {
  const cell = { date: '2026-12-21', record: undefined };
  assert.deepEqual(entryOf('e', cell, '8', ''), { employmentId: 'e', date: '2026-12-21', ordinaryHundredths: '800', overtimeHundredths: '0' });
  const record = { id: 'r' } as Parameters<typeof entryOf>[1]['record'];
  assert.equal(entryOf('e', { ...cell, record }, '0', '0')?.replaces, 'r');
  assert.equal(entryOf('e', cell, '8', 'x'), undefined);
});
