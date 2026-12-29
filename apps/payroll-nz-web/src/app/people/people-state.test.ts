import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, type Api } from '../api.ts';
import { PeopleStore, PersonStore } from './people-state.ts';
import { paidAfterSaid } from './people.ts';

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

test('details are sent with the code on record, and a last day before approved pay is said', async () => {
  const sent: unknown[] = [];
  const api = {
    person: async () => ({ code: 'E1', born: '1990-01-01' }),
    changePerson: async (person: unknown) => void sent.push(person),
    recordEnd: async (end: { end: string | null }) => {
      sent.push(end);
      return end.end === null ? [] : [{ from: '2026-03-02', to: '2026-03-08' }];
    },
  } as unknown as Api;
  const store = new PersonStore(api);
  await store.show('E1');
  const said = () => {
    const now = store.state();
    return now.kind === 'ready' ? now.said : now.kind;
  };
  assert.equal(await store.change({ name: 'Invented, Person', born: '1990-02-02', irdState: 'not-given', bankState: 'not-given' }), true);
  const role = { role: 'Cook', start: '2026-01-05', end: null, endReason: null };
  assert.equal(await store.change({ name: 'Invented, Person', born: '' }), false);
  store.open('end0');
  await store.recordEnd(role, { end: '2026-03-04', endReason: ' ' });
  assert.deepEqual(problemOf(store), ['Give the last day and why they left.', 'end0']);
  await store.recordEnd(role, { end: '2026-01-01', endReason: 'resigned' });
  assert.deepEqual(problemOf(store), ['The last day is on or after the first day.', 'end0']);
  await store.recordEnd(role, { end: '2026-03-04', endReason: 'resigned' });
  assert.equal(said(), paidAfterSaid('2026-03-04', [{ from: '2026-03-02', to: '2026-03-08' }], new Date().getFullYear()));
  await store.removeEnd(role);
  assert.equal(said(), '');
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
  const store = new PersonStore({ person: async () => ({ code: 'E1', born: '1990-01-01' }), changePerson: refuse, recordEnd: refuse } as unknown as Api);
  await store.show('E1');
  store.open('details');
  assert.equal(await store.change({ name: 'Invented, Person', born: '1990-02-02', irdState: 'not-given', bankState: 'not-given' }), false);
  assert.deepEqual(problemOf(store), ['A run rests on it.', 'details']);
  store.open('end0');
  await store.recordEnd({ role: 'Cook', start: '2026-01-05', end: null, endReason: null }, { end: '2026-03-04', endReason: 'resigned' });
  assert.deepEqual(problemOf(store), ['A run rests on it.', 'end0']);
});
