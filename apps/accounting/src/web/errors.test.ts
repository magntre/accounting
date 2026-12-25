import assert from 'node:assert/strict';
import test from 'node:test';
import { SignInError } from '../../../../libs/signin/src/flow.ts';
import { codeFor } from './errors.ts';

test('a refusal of the sign-in library is answered with its own code', () => {
  for (const code of ['bad_request', 'provider_unavailable'] as const) {
    assert.equal(codeFor(new SignInError(code)), code);
  }
});
