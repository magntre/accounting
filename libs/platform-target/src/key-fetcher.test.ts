import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as settled } from 'node:timers/promises';
import { createKeyFetcher, createVerifier, type KeyState } from './index.ts';
import { claims, METHOD, NOW_SECONDS, testKey } from './test-tokens.ts';

const first = testKey();
const second = testKey();
const only = (...keys: ReturnType<typeof testKey>[]) => JSON.stringify({ keys: keys.map((key) => key.jwk) });

const WALL_EPOCH = 1_000_000_000;

function world(random = 0, listening: (state: KeyState) => void = () => {}) {
  let now = 0;
  const timers = new Set<{ at: number; run: () => void }>();
  const fetches: { signal: AbortSignal; answer(jwks: string): void; fail(): void }[] = [];
  const states: KeyState[] = [];
  const fetcher = createKeyFetcher({
    fetchKeys: (signal) =>
      new Promise((answer, reject) => fetches.push({ signal, answer, fail: () => reject(new Error('unavailable')) })),
    wallClock: () => WALL_EPOCH + now,
    monotonicClock: () => now,
    after: (ms, run) => {
      const timer = { at: now + ms, run };
      timers.add(timer);
      return () => void timers.delete(timer);
    },
    random: () => random,
    changed: (state) => {
      states.push(state);
      listening(state);
    },
  });

  async function pass(ms: number) {
    const end = now + ms;
    for (;;) {
      await settled();
      const [next] = [...timers].filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at);
      if (!next) break;
      timers.delete(next);
      now = next.at;
      next.run();
    }
    now = end;
  }

  async function answer(jwks = only(first)) {
    fetches.at(-1)!.answer(jwks);
    await settled();
  }

  async function fail() {
    fetches.at(-1)!.fail();
    await settled();
  }

  return { fetcher, fetches, states, pass, answer, fail };
}

async function started(random?: number) {
  const all = world(random);
  all.fetcher.start();
  await all.answer();
  return all;
}

const kids = (fetcher: ReturnType<typeof world>['fetcher']) => [...(fetcher.held()?.keys.keys() ?? [])];

test('the set is fetched at start and again after 270 to 300 seconds', async () => {
  for (const [random, delay] of [[0, 300_000], [0.999_999, 270_000]]) {
    const { fetches, pass } = await started(random);
    await pass(delay - 1);
    assert.equal(fetches.length, 1);
    await pass(2);
    assert.equal(fetches.length, 2);
  }
});

test('the time a fetch took counts towards the next one', async () => {
  const { fetcher, fetches, pass, answer } = world();
  fetcher.start();
  await pass(4_000);
  await answer();
  await pass(296_000);
  assert.equal(fetches.length, 2);
});

test('a good fetch replaces the set, so a removed key is gone', async () => {
  const { fetcher, pass, answer } = await started();
  await pass(300_000);
  await answer(only(second));
  assert.deepEqual(kids(fetcher), [second.kid]);
});

test('failures keep the last good set and are retried ever later, between 1 and 30 seconds', async () => {
  for (const [random, delays] of [
    [0, [1_000, 2_000, 4_000, 8_000, 15_000, 15_000]],
    [0.999_999, [2_000, 4_000, 8_000, 16_000, 30_000, 30_000]],
  ] as const) {
    const { fetcher, fetches, pass, fail } = await started(random);
    await pass(Math.ceil(300_000 - random * 30_000));
    for (const delay of delays) {
      await fail();
      const before = fetches.length;
      await pass(delay - 1);
      assert.equal(fetches.length, before);
      await pass(1);
      assert.equal(fetches.length, before + 1);
    }
    assert.deepEqual(kids(fetcher), [first.kid]);
  }
});

test('after a good fetch the retries start short again', async () => {
  const { fetches, pass, fail, answer } = await started();
  await pass(300_000);
  for (const delay of [1_000, 2_000, 4_000]) {
    await fail();
    await pass(delay);
  }
  await answer();
  await pass(300_000);
  await fail();
  const before = fetches.length;
  await pass(1_000);
  assert.equal(fetches.length, before + 1);
});

test('a fetched document without a usable key is a failure', async () => {
  const { fetcher, states, pass, answer } = await started();
  await pass(300_000);
  await answer('{"keys":[]}');
  await pass(1_000);
  await answer('not JSON');
  assert.deepEqual(kids(fetcher), [first.kid]);
  assert.deepEqual(states, ['fetched', 'fetch failing']);
});

test('each change of state is reported once', async () => {
  const { states, pass, fail, answer } = await started();
  await pass(300_000);
  for (let attempt = 0; attempt < 30; attempt += 1) {
    await fail();
    await pass(15_000);
  }
  await answer();
  assert.deepEqual(states, ['fetched', 'fetch failing', 'set unusable', 'fetched']);
});

test('the age of a set counts from the start of its fetch', async () => {
  const { fetcher, pass, answer } = world();
  fetcher.start();
  await pass(5_000);
  await answer();
  assert.equal(fetcher.held()?.fetchStartedAt, 0);
});

test('the set is reported unusable only once it is over 10 minutes old', async () => {
  const { states, pass } = await started();
  await pass(600_000);
  assert.deepEqual(states, ['fetched', 'fetch failing']);
  await pass(40_000);
  assert.deepEqual(states, ['fetched', 'fetch failing', 'set unusable']);
});

test('a listener that throws does not stop the fetching', async () => {
  const { fetcher, fetches, pass, answer, fail } = world(0, () => {
    throw new Error('the listener failed');
  });
  fetcher.start();
  await answer();
  await pass(300_000);
  await fail();
  await pass(1_000);
  assert.equal(fetches.length, 3);
  assert.deepEqual(kids(fetcher), [first.kid]);
});

test('a fetch is given up after 10 seconds and retried', async () => {
  const { fetcher, fetches, states, pass, answer } = world();
  fetcher.start();
  await pass(9_999);
  assert.equal(fetches[0].signal.aborted, false);
  await pass(1);
  assert.equal(fetches[0].signal.aborted, true);
  await answer();
  assert.equal(fetcher.held(), undefined);
  assert.deepEqual(states, ['set unusable']);
  await pass(1_000);
  assert.equal(fetches.length, 2);
});

test('an unknown kid starts at most one fetch in 30 seconds, and periodic fetches do not count', async () => {
  const { fetcher, fetches, pass, answer } = await started();
  for (const expected of [2, 2]) {
    void fetcher.refetch();
    assert.equal(fetches.length, expected);
    await answer();
  }
  await pass(29_999);
  await fetcher.refetch();
  assert.equal(fetches.length, 2);
  await pass(1);
  void fetcher.refetch();
  assert.equal(fetches.length, 3);
});

test('a periodic fetch leaves the next unknown kid free to fetch', async () => {
  const { fetcher, fetches, pass, answer } = await started();
  await pass(300_000);
  await answer();
  void fetcher.refetch();
  assert.equal(fetches.length, 3);
});

test('calls join the fetch in flight', async () => {
  const { fetcher, fetches, answer } = await started();
  const waiting = [fetcher.refetch(), fetcher.refetch()];
  assert.equal(fetches.length, 2);
  await answer(only(second));
  await Promise.all(waiting);
  assert.deepEqual(kids(fetcher), [second.kid]);
});

test('a waiting call gives up at its own deadline while the fetch goes on', async () => {
  const { fetcher, pass, answer } = await started();
  let gaveUp = false;
  void fetcher.refetch(WALL_EPOCH + 100).then(() => (gaveUp = true));
  await pass(99);
  assert.equal(gaveUp, false);
  await pass(1);
  assert.equal(gaveUp, true);
  await answer(only(second));
  assert.deepEqual(kids(fetcher), [second.kid]);
});

test('a forced fetch replaces the scheduled one rather than adding to it', async () => {
  const { fetcher, fetches, pass, answer } = await started();
  await pass(100_000);
  void fetcher.refetch();
  await answer();
  await pass(299_999);
  assert.equal(fetches.length, 2);
  await pass(1);
  assert.equal(fetches.length, 3);
});

test('stopping cancels the scheduled fetch', async () => {
  const { fetcher, fetches, pass } = await started();
  fetcher.stop();
  await pass(600_000);
  assert.equal(fetches.length, 1);
});

test('stopping gives up the fetch in flight and fetches no more', async () => {
  const { fetcher, fetches, states, pass } = world();
  fetcher.start();
  fetcher.stop();
  await pass(600_000);
  fetcher.start();
  await fetcher.refetch();
  assert.equal(fetches.length, 1);
  assert.equal(fetches[0].signal.aborted, true);
  assert.deepEqual(states, []);
});

test('the verifier accepts a token of a rotated key through the fetcher', async () => {
  const { fetcher, pass, answer } = await started();
  const verifier = createVerifier({
    issuer: 'core',
    audience: 'target',
    enforced: {},
    keys: fetcher,
    wallClock: () => NOW_SECONDS * 1000,
    monotonicClock: () => 0,
  });
  const result = verifier.verify({ authorization: [second.token(claims())], method: METHOD });
  await answer(only(first, second));
  assert.ok(!('reason' in (await result)));

  void fetcher.refetch();
  await pass(30_000);
  void fetcher.refetch();
  await answer(only(second));
  const removed = await verifier.verify({ authorization: [first.token(claims())], method: METHOD });
  assert.equal('reason' in removed && removed.reason, 'UNKNOWN_KEY');
});
