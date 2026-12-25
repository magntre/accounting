import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signInProblem } from './messages.ts';

test('a code from the address never reaches anything but its own message', () => {
  assert.match(signInProblem('not_linked'), /has not been added/);
  assert.match(signInProblem('link_refused'), /one-time code did not work/);
  assert.match(signInProblem('too_many_requests'), /Wait a minute/);
  for (const code of ['constructor', 'toString', '__proto__', 'nothing']) assert.match(signInProblem(code), /^Something went wrong/);
});
