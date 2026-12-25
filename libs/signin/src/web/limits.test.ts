import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { busy, gate, addressKey, RateLimit, shared } from './limits.ts';

test('each caller is limited by itself, until the next minute', () => {
  let now = 30_000;
  const limit = new RateLimit(2, () => now);
  assert.deepEqual([limit.take('a'), limit.take('a'), limit.take('a')], [0, 0, 30]);
  assert.equal(limit.take('b'), 0);
  now = 59_999;
  assert.equal(limit.take('a'), 1);
  now = 60_000;
  assert.equal(limit.take('a'), 0);
});

test('a full table forgets its oldest caller and refuses nobody new', () => {
  const limit = new RateLimit(1, () => 0, 2);
  assert.deepEqual([limit.take('a'), limit.take('b'), limit.take('c')], [0, 0, 0]);
  assert.equal(limit.take('b'), 60);
  assert.equal(limit.take('a'), 0);
});

test('an IPv6 caller is its /64, and a mapped address is its IPv4', () => {
  assert.equal(addressKey('192.0.2.7'), '192.0.2.7');
  assert.equal(addressKey('::ffff:192.0.2.7'), '192.0.2.7');
  assert.equal(addressKey('2001:db8:1:2:3:4:5:6'), '2001:db8:1:2::/64');
  assert.equal(addressKey('2001:0DB8:1:2::9'), '2001:db8:1:2::/64');
  assert.equal(addressKey('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(addressKey('::1'), '0:0:0:0::/64');
  assert.equal(addressKey('fe80::1%eth0'), 'fe80:0:0:0::/64');
});

test('callers at once share one run, and a later one starts another', async () => {
  const release: (() => void)[] = [];
  let runs = 0;
  const check = shared(() => new Promise<number>((resolve) => release.push(() => resolve(++runs))), 1000);
  const both = [check(), check()];
  release[0]();
  assert.deepEqual(await Promise.all(both), [1, 1]);
  const later = check();
  release[1]();
  assert.equal(await later, 2);
});

test('a failed run fails everyone waiting and is not kept', async () => {
  let runs = 0;
  const check = shared(async () => {
    if (++runs === 1) throw new Error('down');
    return runs;
  }, 1000);
  await Promise.all([assert.rejects(check(), /down/), assert.rejects(check(), /down/)]);
  assert.equal(await check(), 2);
});

test('a run that never answers fails at its deadline and is not kept', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  let runs = 0;
  const check = shared(() => (++runs === 1 ? new Promise<number>(() => {}) : Promise.resolve(runs)), 1000);
  const stuck = assert.rejects(check(), /no answer/);
  mock.timers.tick(1000);
  await stuck;
  assert.equal(await check(), 2);
  mock.timers.reset();
});

test('a gate runs a few at once, lets some wait their turn and refuses the rest', async () => {
  const enter = gate(2, 1, 60_000);
  const ends: (() => void)[] = [];
  const started: number[] = [];
  const work = (id: number) => () => (started.push(id), new Promise<number>((resolve) => ends.push(() => resolve(id))));
  const taken = [1, 2, 3].map((id) => enter(work(id)));
  assert.equal(await enter(work(4)), busy);
  await new Promise(setImmediate);
  assert.deepEqual(started, [1, 2]);
  ends.shift()!();
  await new Promise(setImmediate);
  assert.deepEqual(started, [1, 2, 3]);
  ends.splice(0).forEach((end) => end());
  assert.deepEqual(await Promise.all(taken), [1, 2, 3]);
  await assert.rejects(enter(() => Promise.reject(new Error('lost'))), /lost/);
  const broken = () => {
    throw new Error('at once');
  };
  await assert.rejects(enter(broken), /at once/);
  await assert.rejects(enter(broken), /at once/);
  assert.equal(await enter(async () => 5), 5);
  assert.equal(await enter(async () => 6), 6);
});

test('who waits too long for a turn is refused and never runs', async () => {
  const enter = gate(1, 2, 1);
  let end = () => {};
  const first = enter(() => new Promise<void>((resolve) => (end = resolve)));
  const late = mock.fn(async () => {});
  assert.equal(await enter(late), busy);
  end();
  await first;
  assert.equal(await enter(async () => 2), 2);
  assert.equal(late.mock.callCount(), 0);
});
