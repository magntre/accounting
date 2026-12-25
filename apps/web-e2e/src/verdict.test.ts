import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verdict } from './verdict.ts';

test('a problem nobody expects is reported', () => {
  assert.deepEqual(verdict(['console: a', 'page: b'], [/^console: a$/]), { unexpected: ['page: b'], missing: [] });
});

test('an expected problem that did not happen is reported', () => {
  const expected = /^console: a$/;
  assert.deepEqual(verdict([], [expected]), { unexpected: [], missing: [expected] });
});
