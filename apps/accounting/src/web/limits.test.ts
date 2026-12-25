import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { addressKey, RateLimit, shared } from './limits.ts';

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
