import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as grpc from '@grpc/grpc-js';
import { createRegistration, registrationOf } from './registration.ts';

test('the registration lists each scope and dimension with its methods', () => {
  const table = {
    '/a.S/Read': { scopes: ['read'], dimensions: ['account'] },
    '/a.S/Write': { scopes: ['write', 'read'] },
  };
  assert.deepEqual(registrationOf('target', table), {
    target: 'target',
    scopes: [
      { name: 'read', methods: ['/a.S/Read', '/a.S/Write'] },
      { name: 'write', methods: ['/a.S/Write'] },
    ],
    dimensions: [{ name: 'account', methods: ['/a.S/Read'] }],
  });
});

const settled = () => new Promise((resolve) => setImmediate(resolve));

function registering(outcomes: (grpc.status | 'other' | string[])[], random = 0.5) {
  const delays: number[] = [];
  const lines: unknown[] = [];
  let next = () => {};
  let cancelled = 0;
  const registration = createRegistration({
    register: async () => {
      const outcome = outcomes.shift() ?? [];
      if (Array.isArray(outcome)) return { ignored_scopes: outcome };
      if (outcome === 'other') throw new Error('no secret');
      throw Object.assign(new Error('refused'), { code: outcome, details: 'why' });
    },
    after: (ms, run) => {
      delays.push(ms);
      next = run;
      return () => (cancelled += 1);
    },
    random: () => random,
    log: (event, fields) => lines.push([event, fields]),
  });
  return {
    registration,
    delays,
    lines,
    cancelled: () => cancelled,
    async run(times: number) {
      registration.start();
      await settled();
      for (let done = 1; done < times; done += 1) {
        next();
        await settled();
      }
    },
  };
}

test('it registers again about every 30 seconds', async () => {
  for (const [random, delay] of [
    [0, 25_000],
    [0.5, 30_000],
    [1, 35_000],
  ]) {
    const running = registering([], random);
    await running.run(2);
    assert.deepEqual(running.delays, [delay, delay]);
    assert.deepEqual(running.lines, []);
  }
});

test('an unavailable, slow or failing core is retried sooner, waiting longer each time up to 30 seconds', async () => {
  const { UNAVAILABLE, DEADLINE_EXCEEDED, INTERNAL } = grpc.status;
  const running = registering([UNAVAILABLE, DEADLINE_EXCEEDED, INTERNAL, UNAVAILABLE, UNAVAILABLE, [], UNAVAILABLE], 1);
  await running.run(7);
  assert.deepEqual(running.delays, [2000, 4000, 8000, 16_000, 30_000, 35_000, 2000]);
  assert.deepEqual(running.lines, [
    ['registration failing', { status: 'UNAVAILABLE', message: 'why' }],
    ['registration recovered', {}],
    ['registration failing', { status: 'UNAVAILABLE', message: 'why' }],
  ]);
});

test('a retry wait is cut by at most half', async () => {
  const running = registering([grpc.status.UNAVAILABLE, grpc.status.UNAVAILABLE], 0);
  await running.run(2);
  assert.deepEqual(running.delays, [1000, 2000]);
});

test('any other refusal or failure is repeated at the usual interval', async () => {
  const running = registering([grpc.status.PERMISSION_DENIED, grpc.status.INVALID_ARGUMENT, 'other']);
  await running.run(3);
  assert.deepEqual(running.delays, [30_000, 30_000, 30_000]);
});

test('ignored scopes are logged when they change', async () => {
  const running = registering([['a'], ['a'], ['a', 'b'], []]);
  await running.run(4);
  assert.deepEqual(running.lines, [
    ['scopes ignored by the core', { ignored_scopes: ['a'] }],
    ['scopes ignored by the core', { ignored_scopes: ['a', 'b'] }],
  ]);
});

test('a stop cancels the next registration, and one under way plans none', async () => {
  const running = registering([]);
  await running.run(1);
  running.registration.stop();
  assert.equal(running.cancelled(), 1);
  const during = registering([]);
  during.registration.start();
  during.registration.stop();
  await settled();
  assert.deepEqual(during.delays, []);
});
