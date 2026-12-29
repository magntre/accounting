import assert from 'node:assert/strict';
import test from 'node:test';
import { SignInError } from '../../../../libs/signin/src/flow.ts';
import { codeFor, errorBody, errors, rejected } from './errors.ts';

test('a refusal of the sign-in library is answered with its own code', () => {
  for (const code of ['bad_request', 'provider_unavailable'] as const) {
    assert.equal(codeFor(new SignInError(code)), code);
  }
});

test('an error keeps only its code, and only a passing one is retryable', () => {
  assert.equal(codeFor({ status: 413 }), 'too_large');
  assert.equal(codeFor({ getStatus: () => 404 }), 'not_found');
  assert.equal(codeFor({ status: 418 }), 'bad_request');
  assert.equal(codeFor(new Error('secret detail')), 'internal');
  assert.equal(codeFor(Object.assign(new Error('secret detail'), { code: '55P03' })), 'busy');
  assert.deepEqual(errorBody('internal', 'r'), { error: { code: 'internal', message: 'something went wrong', requestId: 'r' } });
  assert.deepEqual(
    Object.entries(errors).filter(([, entry]) => entry.retryable).map(([code]) => code),
    ['too_many_requests', 'unavailable', 'busy', 'provider_unavailable'],
  );
});

test('the date of a matching bill with no number reaches the answer', () => {
  const { details } = rejected({ refused: [{ code: 'likely_bill', message: 'm', value: 'b', on: '2026-07-02' }], more: 0 });
  assert.equal(details![0]!.on, '2026-07-02');
});

test('a refused correction of the opening balances is a conflict only for what changed under it or fixes its date', () => {
  const answered = (code: string) => codeFor(rejected({ refused: [{ code, message: 'm' }], more: 0 }));
  for (const code of ['opening_changed', 'opening_unbooked', 'reversal_pending', 'bank_first_date', 'history_covers']) assert.equal(answered(code), 'conflict', code);
  for (const code of ['unchanged', 'period_locked', 'rests_on_it', 'opening_gst_moved', 'date_booked_since']) assert.equal(answered(code), 'refused', code);
});
