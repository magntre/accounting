import assert from 'node:assert/strict';
import { test } from 'node:test';
import { entries, signIns, stillPending } from './restore.ts';

function printed(someoneCanSignIn: boolean): { said: string[]; warned: string[] } {
  const said: string[] = [];
  const warned: string[] = [];
  const withoutSignIn = [{ id: 'u1', name: 'Ann' }, { id: 'u2', name: 'Bea', addAgain: true as const }];
  signIns({ withoutSignIn, someoneCanSignIn }, 't', { say: (text) => void said.push(text), warn: (text) => void warned.push(text) });
  return { said, warned };
}

test('a user who had signed in gets a code, and one who never had is added again', () => {
  assert.deepEqual(printed(false), {
    warned: ['nobody can sign in to these books yet: do as below for a user'],
    said: [
      '2 without a sign-in on this server, give each one as follows:',
      '  accounting users code --tenant t --user u1   (Ann)',
      '  never signed in, so: accounting users disable --tenant t --user u2   (Bea)',
      '    then: accounting users add --tenant t --provider <provider> --name <name>',
    ],
  });
  assert.deepEqual(printed(true).warned, []);
});

test('one entry or pending posting is counted as one', () => {
  assert.match(stillPending(1), /^1 posting was .* books it$/);
  assert.match(stillPending(2), /^2 postings were .* books them$/);
  assert.deepEqual([0, 1, 2].map(entries), ['0 entries', '1 entry', '2 entries']);
});
