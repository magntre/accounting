import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../api.ts';
import { consentProblem, dayOf, hostOf, mayPrepare, mayRead, offered } from './assistants-texts.ts';

test('only reports are ticked to begin with, and preparing is said apart from reading', () => {
  assert.deepEqual(offered.map(({ scope, ticked }) => [scope, ticked]), [['books.reports', true], ['books.bank', false], ['books.prepare', false]]);
  assert.equal(mayRead(['books.bank', 'books.prepare', 'books.reports']), 'Reports and the chart of accounts; Bank lines and the text on invoices and bills');
  assert.equal(mayRead(['books.prepare']), 'Nothing yet');
  assert.equal(mayPrepare(['books.reports', 'books.bank']), false);
  assert.equal(mayPrepare(['books.bank', 'books.prepare']), true);
});

test('an assistant is known by the host its name comes from', () => {
  assert.equal(hostOf('https://assistant.example/client.json'), 'assistant.example');
  assert.equal(hostOf('not an address'), 'not an address');
});

test('a day is the day in the business’s time zone', () => {
  assert.equal(dayOf('2026-07-01T13:00:00Z', 'Pacific/Auckland', 2026), '2 Jul');
});

test('a refusal is said in words about the request', () => {
  const problem = (status: number, code: string, detail?: string) =>
    consentProblem(new ApiError(status, code, 'r', detail ? [{ code: detail }] : []), 'Pacific/Auckland');
  assert.match(problem(404, 'not_found'), /Start again from your assistant/);
  assert.match(problem(422, 'refused', 'too_many_connections'), /five assistants/);
  assert.match(problem(403, 'refused', 'code_wrong'), /code is not right/);
});
