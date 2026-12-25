import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as grpc from '@grpc/grpc-js';
import { untilAvailable } from './retry.ts';

function answering(code: grpc.status, failures: number) {
  const calls = { made: 0 };
  const attempt = async () => {
    calls.made += 1;
    if (calls.made <= failures) throw Object.assign(new Error(grpc.status[code]), { code });
    return 'answered';
  };
  return { calls, attempt };
}

const wait = async () => {};

test('a call that was late is sent again, but not for ever', async () => {
  const twice = answering(grpc.status.DEADLINE_EXCEEDED, 2);
  assert.equal(await untilAvailable(twice.attempt, 90, wait), 'answered');
  const always = answering(grpc.status.DEADLINE_EXCEEDED, Infinity);
  await assert.rejects(untilAvailable(always.attempt, 90, wait), { code: grpc.status.DEADLINE_EXCEEDED });
  assert.equal(always.calls.made, 3);
});

test('a refusal is not sent again, and an unavailable server is waited for', async () => {
  const refused = answering(grpc.status.PERMISSION_DENIED, 1);
  await assert.rejects(untilAvailable(refused.attempt, 90, wait), { code: grpc.status.PERMISSION_DENIED });
  assert.equal(refused.calls.made, 1);
  const starting = answering(grpc.status.UNAVAILABLE, 10);
  assert.equal(await untilAvailable(starting.attempt, 90, wait), 'answered');
});

test('after the deadline an unavailable server is not waited for', async () => {
  const gone = answering(grpc.status.UNAVAILABLE, Infinity);
  await assert.rejects(untilAvailable(gone.attempt, -1, wait), { code: grpc.status.UNAVAILABLE });
  assert.equal(gone.calls.made, 1);
});
