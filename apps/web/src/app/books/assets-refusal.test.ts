import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../api.ts';
import { fileRows } from '../bank/file-columns.ts';
import { firstColumns } from './assets-file.ts';
import { sendProblems } from './assets-refusal.ts';

const choice = firstColumns(fileRows(new TextEncoder().encode('name,bought,cost,method,rate,tax value\nA,13/01/2024,900,dv,30,540'))!);
const said = (status: number, unanswered = '', details: ConstructorParameters<typeof ApiError>[3] = []) => sendProblems(new ApiError(status, 'x', 'r1', details), [2], choice, unanswered);

test('a refused row is said with its row, and that nothing was added', () => {
  assert.deepEqual(said(422, 'They may have been added.', [{ code: 'invalid_rate', row: 2 }]), ['Row 2 of the file: the rate is not a percentage from 0 to 100 with at most two decimals.', 'Nothing was added.']);
});

test('an add with no answer says the assets may be there, a check with none does not', () => {
  assert.deepEqual(said(500, 'They may have been added.'), ['They may have been added. Reference: r1']);
  assert.deepEqual(said(0, 'They may have been added.'), ['They may have been added. Reference: r1']);
  assert.deepEqual(said(0), ['The app is not answering. Check your connection. Reference: r1']);
  assert.deepEqual(said(500), ['It was not saved. Reference: r1']);
  assert.deepEqual(said(409, 'They may have been added.'), ['It was not saved. Reference: r1']);
  assert.deepEqual(said(403, 'They may have been added.'), ['You are not allowed to change the register.']);
});
