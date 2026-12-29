import assert from 'node:assert/strict';
import test from 'node:test';
import { Api } from '../api.ts';
import { BookedStore, bookedAmount, bookedWord, type Booked } from './booked-state.ts';

const booked: Booked = { line: 'b', account: 'a', payee: 'Harbour Hardware', amount: '46.00', to: '6200 Repairs', state: 'pending' };

function answering(...answers: [number, unknown][]) {
  const store = new BookedStore(new Api(async () => {
    const [status, body] = answers.shift()!;
    return new Response(JSON.stringify(body), { status });
  }));
  store.made(booked);
  return store;
}

const coding = (state: string, undo: object | null = null): [number, unknown] => [200, { coding: { key: 'k', state, refusal: null, contact: null, note: null, entry: [], undo } }];

test('a booking is called booked only once the ledger has it', async () => {
  const store = answering(coding('pending'), coding('booked'));
  assert.equal(bookedWord(store.last()!), 'Being booked');
  const first = store.last();
  await store.look();
  assert.notEqual(store.last(), first);
  assert.equal(bookedWord(store.last()!), 'Being booked');
  await store.look();
  assert.equal(bookedWord(store.last()!), 'Booked');
});

test('a booking the ledger refuses is never called booked', async () => {
  for (const state of ['refused', 'conflicted']) {
    const store = answering(coding(state));
    await store.look();
    assert.equal(bookedWord(store.last()!), 'Not booked');
  }
});

test('nothing is said of a booking that was taken back', async () => {
  for (const answer of [coding('booked', { state: 'pending', refusal: null }), [200, { coding: null }] as [number, unknown]]) {
    const store = answering(answer);
    await store.look();
    assert.equal(store.last(), undefined);
  }
  const store = answering();
  store.forget('other');
  assert.equal(store.last(), booked);
  store.forget('b');
  assert.equal(store.last(), undefined);
});

test('a question that fails keeps the words and can be asked again', async () => {
  const store = answering([500, {}], coding('booked'));
  await store.look();
  assert.deepEqual(store.last(), booked);
  assert.notEqual(store.last(), booked);
  await store.look();
  assert.equal(store.last()?.state, 'booked');
});

test('a late answer says nothing of the booking made since', async () => {
  const store = answering(coding('refused'));
  const looking = store.look();
  store.made({ ...booked, line: 'c' });
  await looking;
  assert.equal(store.last()?.line, 'c');
  assert.equal(store.last()?.state, 'pending');
});

test('money out is told without its sign, as money in is', () => {
  assert.equal(bookedAmount('-4600', 2), '46.00');
  assert.equal(bookedAmount('241500', 2), '2,415.00');
});
