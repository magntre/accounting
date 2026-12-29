import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, type Api } from '../api.ts';
import { PeopleStore, PersonStore } from './people-state.ts';

const problemOf = (store: PeopleStore | PersonStore) => {
  const now = store.state();
  return now.kind === 'ready' ? [now.problem, now.adding] : now.kind;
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
  store.open(true);
  const typed = { code: 'E1', name: 'Invented, Person', born: '2000-01-01', irdState: 'not-given', bankState: 'not-given' };
  assert.equal(await store.add({ ...typed, name: '' }), undefined);
  assert.equal(asked, 0);
  assert.equal(await store.add(typed), undefined);
  assert.deepEqual(problemOf(store), ['This code is already used.', true]);
  assert.equal(await store.add({ ...typed, code: 'E9' }), undefined);
  assert.deepEqual([problemOf(store), asked], [['This code is already used by Held, Person.', true], 1]);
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
  assert.deepEqual([sent, reads, problemOf(store)], [[{ code: 'E1', role: 'Cook', start: '2026-01-05', end: null }], 2, ['', false]]);
});
