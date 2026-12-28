import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../api.ts';
import { accountProblem, importLabel, listCaption, problem, rowProblem, starterProblem, stopQuestion, summary, useProblem } from './chart-texts.ts';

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

test('the question before stopping says the balance, and a refusal says what holds the account', () => {
  const account = { code: '470', name: 'Old costs' };
  assert.match(stopQuestion(account, [], 'NZD'), /^Stop using 470 Old costs\? It is offered in no list/);
  assert.match(stopQuestion(account, [{ amount: '-123450', currency: 'NZD', decimals: 2 }], 'NZD'), /a balance of 1,234\.50 NZD credit\./);
  const held = (code: string, value: string) => useProblem(new ApiError(400, 'refused', 'r', [{ code, value }]));
  assert.equal(held('held_role', 'sales'), 'It stays in use: the books need it for sales from the billing system. While nothing is booked to it, you can choose another account for that under Accounts the books need.');
  assert.equal(held('held_role', 'gateway_clearing'), 'It stays in use: the books book money from a payment gateway to it.');
  assert.equal(held('held_payroll', 'wages'), 'It stays in use: pay runs book to it as "Wages, the cost". Choose another account for that on Settings, Payroll accounts first.');
  assert.equal(summary({ added: 0, renamed: 0, unchanged: 3, stopped: 1 }), '0 new accounts, 0 renamed, 3 unchanged. 1 account in the file is not in use, and stays so.');
});

test('a refused add or rename says which part, and why a type stays', () => {
  const refusal = (...codes: string[]) => accountProblem(new ApiError(409, 'conflict', '', codes.map((code) => ({ code }))));
  assert.equal(refusal('code_taken'), 'Another account already has this code.');
  assert.match(refusal('type_booked'), /something is already booked/);
  assert.equal(refusal('type_held', 'held_bank'), 'The type stays while it is a bank account. The name can still change.');
});

test('a refused ready-made chart says why', () => {
  const refusal = (code: string) => starterProblem(new ApiError(409, 'conflict', '', [{ code }]));
  assert.match(refusal('chart_exists'), /already have accounts/);
  assert.match(refusal('no_books'), /not set up/);
  assert.match(refusal('other'), /Try again/);
});
