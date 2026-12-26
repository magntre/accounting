import assert from 'node:assert/strict';
import test from 'node:test';
import { SignInError } from '../../../../libs/signin/src/flow.ts';
import { codeFor, errorBody, errors } from './errors.ts';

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
