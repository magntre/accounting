import assert from 'node:assert/strict';
import test from 'node:test';
import { fake } from '../test/outbox.ts';
import { exit } from './command.ts';
import { send } from './posting-commands.ts';

test('a command names its own posting, and fails for it, when others are delivered in its place', async () => {
  const { delivery, postings } = fake(['refused-before', 'another']);
  Object.assign(postings[0], { state: 'refused', refusal: 'locked' });
  const said: string[] = [];
  const output = { say: (line: string) => said.push(line), warn: () => undefined };
  assert.equal(await send(delivery, 'posting-1', output), exit.failed);
  assert.deepEqual(said, ['another 2026-04-01 booked entry-1', 'refused-before 2026-04-01 refused locked']);
});
