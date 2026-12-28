import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { BusinessNameStore } from './business-state.ts';

function business(answer: () => Response) {
  const calls: string[] = [];
  let name = 'Old Name';
  const api = new Api(async (path, init) => (calls.push(`${init?.method} ${path} ${init?.body}`), answer()));
  return { calls, store: new BusinessNameStore(api, () => name, (renamed) => (name = renamed)), name: () => name };
}

test('a new name is sent without the space around it and becomes the name shown', async () => {
  const { calls, store, name } = business(() => Response.json({ name: 'New Name' }));
  assert.equal(store.text(), 'Old Name');
  assert.equal(store.changed(), false);
  store.write('  New Name ');
  assert.equal(store.changed(), true);
  await store.save();
  assert.deepEqual(calls, ['POST /api/business-name {"name":"New Name"}']);
  assert.equal(name(), 'New Name');
  assert.equal(store.changed(), false);
  assert.deepEqual(store.saving(), { kind: 'saved' });
});

test('a blank name is not sent, and a refused one keeps what was typed', async () => {
  const { calls, store, name } = business(() => Response.json({ error: { code: 'refused', details: [{ code: 'name' }] } }, { status: 400 }));
  store.write('   ');
  await store.save();
  assert.deepEqual(calls, []);
  assert.deepEqual(store.saving(), { kind: 'failed', words: 'The name is 1 to 100 characters.' });
  store.write('Bad');
  await store.save();
  assert.equal(store.text(), 'Bad');
  assert.equal(name(), 'Old Name');
});

test('a name that was not allowed or may not have arrived is said so', async () => {
  for (const [status, words] of [[403, 'You are not allowed to change the name.'], [503, 'We could not tell whether it was saved. Press Save again: saving the same twice does no harm.']] as const) {
    const { store } = business(() => Response.json({ error: { code: status === 403 ? 'forbidden' : 'unavailable' } }, { status }));
    store.write('New Name');
    await store.save();
    assert.deepEqual(store.saving(), { kind: 'failed', words });
  }
});
