import assert from 'node:assert/strict';
import { test } from 'node:test';
import { notTakenBack } from './coding-texts.ts';

test('a line that could not be taken back says so, unless the ledger already has the opposite entry', () => {
  assert.equal(notTakenBack('PERIOD_LOCKED through 2026-01-31'), 'It could not be taken back: the period is closed, up to 31 Jan 2026. The line is still coded.');
  assert.equal(notTakenBack('ALREADY_REVERSED by x'), 'The ledger already has the opposite entry, but the line still shows as coded. An administrator has to sort this out.');
  assert.match(notTakenBack(null), /the ledger did not take it\. The line is still coded/);
});
