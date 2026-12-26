import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../api.ts';
import type { Journal } from './journals-api.ts';
import { problems, stateWords, total, undoRefused } from './journals-texts.ts';

const nzd = (amount: string) => ({ amount, currency: 'NZD' });
const journal: Journal = {
  id: 'j',
  date: '2026-01-31',
  reason: 'Accrual',
  writtenBy: 'Sam',
  writtenAt: '2026-02-01T00:00:00Z',
  state: 'booked',
  entryId: 'e',
  refusal: null,
  undo: null,
  undoRefusal: null,
  lines: [
    { code: '6100', name: 'Rent', side: 'debit', amount: nzd('100000') },
    { code: '2200', name: 'GST', side: 'debit', amount: nzd('15000') },
    { code: '8200', name: 'Accrued', side: 'credit', amount: nzd('99900') },
  ],
};

test('the total is the debit side', () => {
  assert.equal(total(journal, 2), '1,150.00');
});

test('the state is said in words, a refusal with why', () => {
  assert.deepEqual(stateWords(journal), { words: 'In the books', wrong: false });
  assert.deepEqual(stateWords({ ...journal, undo: 'pending' }), { words: 'Being undone', wrong: false });
  assert.deepEqual(stateWords({ ...journal, undo: 'conflicted' }), { words: 'Undoing it needs an administrator', wrong: true });
  assert.deepEqual(stateWords({ ...journal, state: 'pending' }), { words: 'On its way to the ledger', wrong: false });
  assert.deepEqual(stateWords({ ...journal, state: 'conflicted' }), { words: 'Needs an administrator', wrong: true });
  assert.deepEqual(stateWords({ ...journal, state: 'refused' }), { words: 'Refused', wrong: true });
  assert.equal(stateWords({ ...journal, undo: 'booked' }).words, 'Undone');
  assert.equal(stateWords({ ...journal, state: 'refused', refusal: 'PERIOD_LOCKED through 2026-01-31' }).words, 'Refused: the period is locked, up to 31 Jan 2026');
  assert.equal(stateWords({ ...journal, state: 'refused', refusal: 'INTERNAL' }).words, 'Refused: the ledger did not take it (INTERNAL)');
});

test('a refused undo says why when the ledger gave a reason', () => {
  assert.equal(
    undoRefused('PERIOD_LOCKED through 2026-06-30'),
    'The books did not take the reversal (the period is locked, up to 30 Jun 2026), so the journal is still in the books.',
  );
  assert.equal(undoRefused(''), 'The books did not take the reversal, so the journal is still in the books.');
});

test('a refusal is said in words, and an unknown outcome of an undo says where to look', () => {
  const refused = new ApiError(400, 'refused', 'r', [{ code: 'not_booked' }, { code: 'closed' }]);
  assert.deepEqual(problems(refused, 'undo'), ['Only a journal that is in the books can be undone.', 'The books do not take this (closed).']);
  assert.match(problems(new ApiError(0, 'unreachable', ''), 'undo')[0]!, /Load the page again/);
  assert.match(problems(new ApiError(500, 'internal', 'abc'), 'read')[0]!, /Reference: abc/);
  assert.match(problems(new ApiError(0, 'unreachable', ''), 'read')[0]!, /not answering/);
  assert.deepEqual(problems(new ApiError(403, 'forbidden', ''), 'undo'), ['You are not allowed to do this.']);
  assert.deepEqual(problems(new ApiError(429, 'too_many_requests', ''), 'read'), ['Too many tries. Wait a minute.']);
  assert.match(problems(new ApiError(503, 'unavailable', ''), 'undo')[0]!, /Load the page again/);
  assert.match(problems(new ApiError(400, 'bad_request', 'abc'), 'undo')[0]!, /Reference: abc/);
  assert.deepEqual(problems(new ApiError(400, 'refused', 'r', [{ code: 'no_books' }]), 'read'), ['The books are not set up yet. An administrator runs setup first.']);
});

test('refusals name their line, and an unknown outcome says it is safe to press again', () => {
  const refused = new ApiError(400, 'refused', 'r', [{ code: 'unknown_account', row: 2 }, { code: 'unbalanced' }]);
  assert.deepEqual(problems(refused, 'read'), ['Line 2: no account has this code.', 'The debits and the credits are not equal.']);
  assert.match(problems(new ApiError(0, 'unreachable', ''), 'write')[0]!, /never written twice/);
  assert.match(problems(new ApiError(500, 'internal', 'abc'), 'read')[0]!, /Reference: abc/);
});
