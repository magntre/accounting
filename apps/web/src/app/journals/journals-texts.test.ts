import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../api.ts';
import type { Journal } from './journals-api.ts';
import { problems, stateWords, total, undoRefused, writeAgain } from './journals-texts.ts';
import { movedWords } from '../moved-words.ts';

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
  assert.deepEqual(stateWords({ ...journal, undo: 'conflicted' }), { words: 'Not undone: tell the person who runs the server', wrong: true });
  assert.deepEqual(stateWords({ ...journal, state: 'pending' }), { words: 'On its way to the ledger', wrong: false });
  assert.deepEqual(stateWords({ ...journal, state: 'conflicted' }), { words: 'Not booked: tell the person who runs the server', wrong: true });
  assert.deepEqual(stateWords({ ...journal, state: 'refused' }), { words: 'Refused', wrong: true });
  assert.equal(stateWords({ ...journal, undo: 'booked' }).words, 'Undone');
  assert.equal(stateWords({ ...journal, state: 'refused', refusal: 'PERIOD_LOCKED through 2026-01-31' }).words, 'Refused: the period is closed, up to 31 Jan 2026');
  assert.equal(stateWords({ ...journal, state: 'refused', refusal: 'INTERNAL' }).words, 'Refused: the ledger did not take it');
});

test('a refused undo says why when the ledger gave a reason', () => {
  assert.equal(
    undoRefused('PERIOD_LOCKED through 2026-06-30'),
    'The books did not take the reversal (the period is closed, up to 30 Jun 2026), so the journal is still in the books.',
  );
  assert.equal(undoRefused(''), 'The books did not take the reversal, so the journal is still in the books.');
});

test('a refusal is said in words, and an unknown outcome of an undo says where to look', () => {
  const refused = new ApiError(400, 'refused', 'r', [{ code: 'not_booked' }, { code: 'closed' }]);
  assert.deepEqual(problems(refused, 'undo'), ['Only a journal that is in the books can be undone.', 'The books do not take this (closed).']);
  assert.match(problems(new ApiError(0, 'unreachable', ''), 'undo')[0]!, /Load the page again/);
  assert.match(problems(new ApiError(400, 'refused', 'r', [{ code: 'conflicted' }]), 'undo')[0]!, /^Nothing was undone/);
  assert.match(problems(new ApiError(500, 'internal', 'abc'), 'read')[0]!, /Reference: abc/);
  assert.match(problems(new ApiError(0, 'unreachable', ''), 'read')[0]!, /not answering/);
  assert.deepEqual(problems(new ApiError(403, 'forbidden', ''), 'undo'), ['You are not allowed to do this. Ask an owner of the books.']);
  assert.deepEqual(problems(new ApiError(429, 'too_many_requests', ''), 'read'), ['Too many tries. Wait a minute.']);
  assert.match(problems(new ApiError(503, 'unavailable', ''), 'undo')[0]!, /Load the page again/);
  assert.match(problems(new ApiError(400, 'bad_request', 'abc'), 'undo')[0]!, /Reference: abc/);
  assert.deepEqual(problems(new ApiError(400, 'refused', 'r', [{ code: 'no_books' }]), 'read'), ['The books are not set up yet. The person who runs the server runs setup first.']);
});

test('refusals name their line, and an unknown outcome says it is safe to press again', () => {
  const refused = new ApiError(400, 'refused', 'r', [{ code: 'unknown_account', row: 2 }, { code: 'unbalanced' }]);
  assert.deepEqual(problems(refused, 'read'), ['Line 2: no account has this code.', 'The debits and the credits are not equal.']);
  assert.match(problems(new ApiError(0, 'unreachable', ''), 'write')[0]!, /never written twice/);
  assert.match(problems(new ApiError(500, 'internal', 'abc'), 'read')[0]!, /Reference: abc/);
});

test('the words before a late booking give the true date, the day booked, the year and the GST return', () => {
  const booked = { bookedOn: '2026-04-01' };
  assert.deepEqual(movedWords(booked, '2026-03-28'), [
    'Dated 28 Mar 2026. The books are closed for that day, so it is booked on 1 Apr 2026, the first day that is open. Reports up to the day before stay as they are.',
  ]);
  const years = { counts: '2027-03-31', not: '2026-03-31' };
  const [first, year, gst] = movedWords({ ...booked, years, gst: { periodEnd: '2026-03-31', filed: false } });
  assert.match(first!, /^The books are closed for the day it was booked, so the undo is booked on 1 Apr 2026,/);
  assert.equal(year, 'It counts in the year to 31 Mar 2027, not in the year to 31 Mar 2026.');
  assert.equal(gst, 'GST: it counts in the return for the period ending 31 Mar 2026.');
  assert.match(movedWords({ ...booked, gst: { periodEnd: '2026-03-31', filed: true } })[1]!, /is recorded as filed\. .*needs an amendment/);
  assert.equal(
    movedWords({ ...booked, gst: { periodEnd: '2026-03-31', filed: true, whenPaid: true } })[1],
    'GST: the return for the period ending 31 Mar 2026 is recorded as filed and does not change; this GST counts when money is paid, not on this date.',
  );
});

test('another date is asked for only when the books are closed for the date', () => {
  assert.equal(writeAgain('PERIOD_LOCKED through 2026-06-30'), 'Write it again with another date');
  assert.deepEqual([writeAgain('UNKNOWN_ACCOUNT'), writeAgain(null)], ['Write it again', 'Write it again']);
});

test('box 9 typed as a debit is told where it goes', () => {
  const error = new ApiError(400, 'refused', 'r', [{ code: 'tax_code', row: 2 }]);
  assert.deepEqual(problems(error, 'write'), ['Line 2: GST to give back is typed in Credit.']);
});
