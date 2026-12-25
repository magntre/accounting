import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signInProblem } from './messages.ts';

test('a code from the address never reaches anything but its own message', () => {
  assert.match(signInProblem('not_linked'), /has not been added/);
  for (const code of ['constructor', 'toString', '__proto__', 'nothing']) assert.match(signInProblem(code), /^Something went wrong/);
});
