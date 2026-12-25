import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { HeldStore, type HeldState } from './held-state.ts';

type Held = Extract<HeldState, { kind: 'held' }>;

const candidate = { id: 'a', date: '2026-03-12', amount: { amount: '-1250', currency: 'NZD' }, description: 'Fee', excluded: null, held: false, coding: null };
const listed: [number, unknown] = [200, { candidates: [candidate] }];
const refusal = (code: string): [number, unknown] => [409, { error: { code: 'conflict', requestId: 'r', details: [{ code }] } }];

async function opened(answer: [number, unknown], read = listed) {
  const sent: unknown[] = [];
  let reads = 0;
  const api = new Api(async (_path, init) => {
    if (init.body) sent.push(JSON.parse(String(init.body)));
    else reads += 1;
    const [status, body] = init.body ? answer : read;
    return new Response(JSON.stringify(body), { status });
  });
  const store = new HeldStore(api, 'c', 'NZD');
  await store.load();
  return { store, sent, reads: () => reads, held: () => store.state() as Held };
}

test('pressed twice it is decided once, with the chosen line or none', async () => {
  for (const same of ['a', null]) {
    const { store, sent } = await opened([200, {}]);
    await Promise.all([store.decide(same), store.decide(same)]);
    assert.deepEqual(sent, [{ same }]);
    assert.equal(store.state().kind, 'decided');
  }
});

test('a lost answer can be chosen again, and a choice that no longer fits reads the lines again', async () => {
  const lost = await opened([503, {}]);
  await lost.store.decide('a');
  assert.match(lost.held().problems[0]!, /never decided twice/);
  await lost.store.decide('a');
  assert.equal(lost.sent.length, 2);
  const moved = await opened(refusal('not_the_same'));
  await moved.store.decide('a');
  assert.equal(moved.reads(), 2);
  assert.deepEqual(moved.held().problems, ['That line can no longer be the same one. Look again.']);
});

test('a line decided or removed elsewhere is said to have moved, and one gone at the bank says so', async () => {
  for (const code of ['not_held', 'no_line']) {
    const decided = await opened(refusal(code));
    await decided.store.decide(null);
    assert.equal(decided.store.state().kind, 'moved');
    const read = await opened([200, {}], refusal(code));
    assert.equal(read.store.state().kind, 'moved');
  }
  const gone = await opened([200, {}], refusal('gone'));
  assert.deepEqual(gone.store.state(), { kind: 'failed', problems: ['The bank no longer has this line.'] });
  const vanished = await opened(refusal('gone'));
  await vanished.store.decide('a');
  assert.equal(vanished.reads(), 2);
  for (const bad of [{ id: 'a' }, { ...candidate, amount: { amount: -1250, currency: 'NZD' } }, { ...candidate, amount: { amount: '-12.50', currency: 'NZD' } }, { ...candidate, amount: { amount: '-1250', currency: 'AUD' } }]) {
    const read = await opened([200, {}], [200, { candidates: [bad] }]);
    assert.equal(read.store.state().kind, 'failed');
  }
  const denied = await opened([403, { error: { code: 'forbidden', requestId: 'r' } }]);
  await denied.store.decide('a');
  assert.deepEqual(denied.held().problems, ['You are not allowed to decide on held lines.']);
});
