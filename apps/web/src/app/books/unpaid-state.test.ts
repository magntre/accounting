import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { openingItems } from './books-api.ts';
import { UnpaidStore } from './unpaid-state.ts';

const result = { added: 1, known: 0, contacts: 1, sides: [], gstDiffers: false, gstToMove: false };

function books(saveStatus = 200) {
  const calls: string[] = [];
  const api = new Api(async (path, init) => {
    calls.push(`${init.method} ${path}`);
    const status = path.endsWith('dryRun=true') ? 200 : saveStatus;
    return Response.json(status === 200 ? result : { error: { code: 'internal' } }, { status });
  });
  return { store: new UnpaidStore(api), calls };
}

test('a file is checked first and saved only after that', async () => {
  const { store, calls } = books();
  await store.save();
  await store.check(new Blob(['kind\n']));
  assert.equal(store.step().kind, 'checked');
  await store.save();
  await store.save();
  assert.deepEqual(calls, ['POST /api/opening/items?dryRun=true', 'POST /api/opening/items']);
  assert.deepEqual(store.step(), { kind: 'saved', result });
});

test('another file chosen drops the check, and a lost save is told apart', async () => {
  const { store, calls } = books(500);
  await store.check(new Blob(['a']));
  store.forget();
  await store.save();
  assert.equal(calls.length, 1);
  await store.check(new Blob(['b']));
  await store.save();
  const step = store.step();
  assert.deepEqual([step.kind, step.kind === 'failed' && step.step], ['failed', 'save']);
});

test('an answer that arrives after the file was dropped is not shown', async () => {
  const { store, calls } = books();
  const checking = store.check(new Blob(['a']));
  store.forget();
  await checking;
  assert.equal(store.step().kind, 'idle');
  await store.save();
  assert.ok(calls.every((call) => call.endsWith('dryRun=true')));
});

test('an answer that is not the one expected is not shown', async () => {
  const nzd = { amount: '0', currency: 'NZD' };
  const side = { side: 'payable', file: nzd, opening: nzd, difference: nzd };
  const answered = (body: object) => openingItems(new Api(async () => Response.json(body)), new Blob([]), true);

  await answered({ ...result, sides: [side, { ...side, atHome: { file: nzd, opening: nzd, difference: nzd } }] });
  const wrong = [
    { ...result, added: '1' },
    { ...result, gstToMove: undefined },
    { ...result, sides: [{ ...side, side: 'other' }] },
    { ...result, sides: [{ ...side, difference: undefined }] },
    { ...result, sides: [{ ...side, atHome: { file: nzd, opening: nzd } }] },
  ];
  for (const body of wrong) await assert.rejects(answered(body), JSON.stringify(body));
});
