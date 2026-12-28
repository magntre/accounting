import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../api.ts';
import { codingProblems, filledText, notTakenBack, unfinishedText } from './coding-texts.ts';

test('a line that could not be taken back says so, unless the ledger already has the opposite entry', () => {
  assert.equal(notTakenBack('PERIOD_LOCKED through 2026-01-31'), 'It could not be taken back: the period is closed, up to 31 Jan 2026. The line is still coded.');
  assert.equal(notTakenBack('ALREADY_REVERSED by x'), 'The ledger already has the opposite entry, but the line still shows as coded. Tell the person who runs the server.');
  assert.match(notTakenBack(null), /the ledger did not take it\. The line is still coded/);
  assert.match(notTakenBack('SOMETHING_NEW'), /still coded\. Tell the person who runs the server this code: SOMETHING_NEW\.$/);
});

test('a refusal to code says what to do, and an unknown one gives its code', () => {
  const said = (code: string) => codingProblems(new ApiError(409, 'conflict', 'r', [{ code }]), true)[0];
  assert.equal(said('already_reversed'), 'The ledger already has this as taken back, and will not do it twice. Tell the person who runs the server.');
  assert.equal(said('something_new'), 'The books do not take this. Tell the person who runs the server this code: something_new.');
});

test('a refusal about what a part pays or its GST code says invoice or bill and GST code', () => {
  const said = (code: string) => codingProblems(new ApiError(409, 'conflict', 'r', [{ code }]), true)[0];
  assert.equal(said('unknown_document'), 'This invoice or bill is no longer open.');
  assert.equal(said('twice'), 'The same invoice or bill is in two parts.');
  assert.equal(said('paid_already'), 'This invoice or bill is paid already.');
  assert.equal(said('tax-reason'), 'Choose the reason that goes with this GST code.');
  assert.equal(said('not-registered'), 'No GST code applies on this date.');
  assert.equal(unfinishedText({ row: 1, field: 'settles' }, 2, false), 'Enter how much of the invoice or bill this pays, in its own currency.');
  assert.equal(unfinishedText({ row: 1, field: 'tax' }, 2, false), 'Choose a GST code.');
  assert.match(filledText({ date: '2026-03-02', text: 'RENT' }, 2026), /^GST code as last used with this account/);
});
