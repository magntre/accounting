import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, type Api } from '../api.ts';
import { PeopleStore, PersonStore } from './people-state.ts';

const problemOf = (store: PeopleStore | PersonStore) => {
  const now = store.state();
  return now.kind === 'ready' ? [now.problem, now.form] : now.kind;
};

test('a person is added once everything is there, and a refusal keeps the form open', async () => {
  const sent: unknown[] = [];
  let refuse = true;
  let asked = 0;
  const api = {
    people: async () => ({ people: [{ code: 'E9', name: 'Held, Person', employments: [] }] }),
    addPerson: async (person: unknown) => {
      asked += 1;
      if (refuse) throw new ApiError(400, 'refused', 'R', [{ column: 'employee', code: 'is already used' }]);
      sent.push(person);
    },
  } as unknown as Api;
  const store = new PeopleStore(api);
  await store.load();
  store.open('add');
  const typed = { code: 'E1', name: 'Invented, Person', born: '2000-01-01', irdState: 'not-given', bankState: 'not-given' };
  assert.equal(await store.add({ ...typed, name: '' }), undefined);
  assert.equal(asked, 0);
  assert.equal(await store.add(typed), undefined);
  assert.deepEqual(problemOf(store), ['This code is already used.', 'add']);
  assert.equal(await store.add({ ...typed, code: 'E9' }), undefined);
  assert.deepEqual([problemOf(store), asked], [['This code is already used by Held, Person.', 'add'], 1]);
  refuse = false;
  assert.equal(await store.add(typed), 'E1');
  assert.equal(sent.length, 1);
});

test('a role is added for the person shown, who is then read again', async () => {
  const sent: unknown[] = [];
  let reads = 0;
  const api = {
    person: async () => ({ code: 'E1', reads: ++reads }),
    addEmployment: async (role: unknown) => void sent.push(role),
  } as unknown as Api;
  const store = new PersonStore(api);
  await store.show('E1');
  assert.equal(await store.addRole({ role: 'Cook', start: '2026-01-05' }), true);
  assert.deepEqual([sent, reads, problemOf(store)], [[{ code: 'E1', role: 'Cook', start: '2026-01-05', end: null }], 2, ['', '']]);
});

test('details are sent with the code on record, and a last day can be removed again', async () => {
  const sent: unknown[] = [];
  const api = {
    person: async () => ({ code: 'E1', born: '1990-01-01' }),
    touchedByBirth: async () => [],
    changePerson: async (person: unknown) => void sent.push(person),
    recordEnd: async (end: { end: string | null }) => {
      sent.push(end);
    },
  } as unknown as Api;
  const store = new PersonStore(api);
  await store.show('E1');
  assert.equal(await store.change({ name: 'Invented, Person', born: '1990-02-02', irdState: 'not-given', bankState: 'not-given' }), true);
  const role = { role: 'Cook', start: '2026-01-05', end: null, endReason: null, paidAfter: [] };
  assert.equal(await store.change({ name: 'Invented, Person', born: '' }), false);
  store.open('end0');
  await store.recordEnd(role, { end: '2026-03-04', endReason: ' ' });
  assert.deepEqual(problemOf(store), ['Give the last day and why they left.', 'end0']);
  await store.recordEnd(role, { end: '2026-01-01', endReason: 'resigned' });
  assert.deepEqual(problemOf(store), ['The last day is on or after the first day.', 'end0']);
  await store.recordEnd(role, { end: '2026-03-04', endReason: 'resigned' });
  await store.removeEnd(role);
  assert.deepEqual(sent, [
    { code: 'E1', name: 'Invented, Person', born: '1990-02-02', ird: { state: 'not-given' }, bank: { state: 'not-given' } },
    { code: 'E1', role: 'Cook', start: '2026-01-05', end: '2026-03-04', endReason: 'resigned' },
    { code: 'E1', role: 'Cook', start: '2026-01-05', end: null, endReason: null },
  ]);
});

test('what the server refuses on a person page is said and the form stays open', async () => {
  const refuse = async () => {
    throw new ApiError(400, 'refused', 'r', [{ code: 'a run rests on it' }]);
  };
  const store = new PersonStore({ person: async () => ({ code: 'E1', born: '1990-01-01' }), touchedByBirth: async () => [], changePerson: refuse, recordEnd: refuse } as unknown as Api);
  await store.show('E1');
  store.open('details');
  assert.equal(await store.change({ name: 'Invented, Person', born: '1990-02-02', irdState: 'not-given', bankState: 'not-given' }), false);
  assert.deepEqual(problemOf(store), ['A run rests on it.', 'details']);
  store.open('end0');
  await store.recordEnd({ role: 'Cook', start: '2026-01-05', end: null, endReason: null, paidAfter: [] }, { end: '2026-03-04', endReason: 'resigned' });
  assert.deepEqual(problemOf(store), ['A run rests on it.', 'end0']);
});

test('a date of birth that touches approved pay is saved only after the runs have been shown', async () => {
  const sent: unknown[] = [];
  const run = { run: 'r1', from: '2026-08-03', to: '2026-08-09', payDate: '2026-08-12' };
  const api = {
    person: async () => ({ code: 'E1', born: '1990-01-01' }),
    touchedByBirth: async () => [run],
    changePerson: async (person: { seen?: string[] }) => void sent.push(person.seen),
  } as unknown as Api;
  const store = new PersonStore(api);
  const confirm = () => {
    const now = store.state();
    return now.kind === 'ready' ? [now.confirm?.runs, now.busy] : now.kind;
  };
  await store.show('E1');
  store.open('details');
  assert.equal(await store.change({ name: 'Invented, Person', born: '2011-02-02', irdState: 'not-given', bankState: 'not-given' }), false);
  assert.deepEqual([confirm(), sent], [[[run], false], []]);
  store.open('');
  assert.deepEqual(confirm(), [undefined, false]);
  assert.equal(await store.confirmBorn(), false);
  await store.change({ name: 'Invented, Person', born: '2011-02-02', irdState: 'not-given', bankState: 'not-given' });
  assert.equal(await store.confirmBorn(), true);
  assert.deepEqual([sent, confirm()], [[['r1']], [undefined, false]]);
});
