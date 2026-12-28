import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../api.ts';
import { importLabel, listCaption, problem, rowProblem, summary } from './chart-texts.ts';

test('a check says what an import would do', () => {
  assert.equal(summary({ added: 1, renamed: 1, unchanged: 0 }), '1 new account, 1 renamed, 0 unchanged.');
  assert.equal(importLabel({ added: 1, renamed: 0, unchanged: 4 }), 'Import 1 account');
  assert.equal(importLabel({ added: 2, renamed: 1, unchanged: 0 }), 'Import 3 accounts');
});

test('a refused row says where and what to do, and never repeats the code of an unknown problem', () => {
  assert.equal(rowProblem({ code: 'bad_type', row: 3, column: 'type' }), 'Row 3, type: Use asset, liability, equity, income or expense.');
  assert.equal(rowProblem({ code: 'field_count', row: 4 }), 'Row 4: This row does not have three fields.');
  assert.equal(rowProblem({ code: 'no_books' }), 'The books are not set up yet. The person who runs the server runs setup first.');
  assert.equal(rowProblem({ code: 'constructor' }), 'This could not be accepted.');
});

test('every refusal the server makes for a chart file has its own words', () => {
  const codes = ['bad_code', 'repeated_code', 'bad_name', 'bad_type', 'type_changed', 'field_count', 'bad_quotes', 'bad_header', 'not_utf8', 'too_many_rows', 'no_books'];
  for (const code of codes) assert.notEqual(rowProblem({ code }), 'This could not be accepted.', code);
});

test('a file is only said to need correcting when rows of it were refused', () => {
  const refused = (row?: number) => problem('check', new ApiError(400, 'refused', '', [{ code: 'x', row }]));
  assert.match(refused(2), /Correct the file/);
  assert.equal(refused(), 'Nothing was imported.');
});

test('only a lost or failed import is said to be uncertain', () => {
  const lost = new ApiError(0, 'unreachable', '');
  assert.match(problem('import', lost), /could not tell/);
  assert.match(problem('import', new ApiError(500, 'internal', '')), /could not tell/);
  assert.match(problem('check', lost), /not answering/);
  assert.match(problem('check', new ApiError(500, 'internal', '')), /Nothing was imported/);
  assert.match(problem('import', new ApiError(409, 'conflict', '', [{ code: 'no_books' }])), /Nothing was imported/);
});

test('one account is not called accounts', () => {
  assert.equal(listCaption(1), '1 account, by code');
  assert.equal(listCaption(13), '13 accounts, by code');
});

test('a repeated code is named', () => {
  assert.equal(rowProblem({ code: 'repeated_code', row: 3, column: 'code', value: '1000' }), 'Row 3, code: The code 1000 is in the file twice.');
});
