import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../api.ts';
import { codingProblems, notTakenBack } from './coding-texts.ts';

test('a line that could not be taken back says so, unless the ledger already has the opposite entry', () => {
  assert.equal(notTakenBack('PERIOD_LOCKED through 2026-01-31'), 'It could not be taken back: the period is closed, up to 31 Jan 2026. The line is still coded.');
  assert.equal(notTakenBack('ALREADY_REVERSED by x'), 'The ledger already has the opposite entry, but the line still shows as coded. An administrator has to sort this out.');
  assert.match(notTakenBack(null), /the ledger did not take it\. The line is still coded/);
  assert.match(notTakenBack('SOMETHING_NEW'), /still coded\. Tell the person who runs the server this code: SOMETHING_NEW\.$/);
});

test('a refusal to code says what to do, and an unknown one gives its code', () => {
  const said = (code: string) => codingProblems(new ApiError(409, 'conflict', 'r', [{ code }]), true)[0];
  assert.equal(said('already_reversed'), 'The ledger already has this as taken back, and will not do it twice. Tell the person who runs the server.');
  assert.equal(said('something_new'), 'The books do not take this. Tell the person who runs the server this code: something_new.');
});
