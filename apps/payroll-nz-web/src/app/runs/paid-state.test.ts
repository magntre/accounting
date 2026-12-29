import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Api } from '../api.ts';
import { PaidStore } from './paid-state.ts';
import type { Fields, ToRecord } from './paid.ts';

const view = {
  employmentId: 'e',
  from: '2027-05-03',
  to: '2027-05-09',
  holidays: [],
  onRecord: [],
  current: { id: 'old', record: {} },
} as unknown as ToRecord;

const typed: Fields = { paidOn: '2027-05-12', kind0: 'time-worked', amount0: '100', 'worked 2027-05-03': '4', anniversaryFell: 'no' };

async function opened() {
  const sent: unknown[] = [];
  const api = {
    paidElsewhere: async () => view,
    recordElsewhere: async (recording: unknown) => {
      sent.push(recording);
    },
  } as unknown as Api;
  const store = new PaidStore(api);
  await store.open('r', 'e');
  return { store, sent };
}

test('a record that cannot be read is said and not sent, a good one is sent', async () => {
  const { store, sent } = await opened();
  assert.equal(await store.record({ ...typed, paidOn: '' }, 1, (date) => date), false);
  const said = store.state();
  assert.ok(said.kind === 'ready' && 'problem' in said);
  assert.equal(sent.length, 0);
  store.changed();
  const after = store.state();
  assert.ok(after.kind === 'ready' && after.problem === '');
  assert.equal(await store.record(typed, 1, (date) => date), true);
  assert.equal(sent.length, 1);
});

test('taking a record back sends which one', async () => {
  const { store, sent } = await opened();
  assert.equal(await store.takeBack(), true);
  assert.deepEqual(sent, [{ id: 'r', employment: 'e', replaces: 'old', takeBack: true }]);
});
