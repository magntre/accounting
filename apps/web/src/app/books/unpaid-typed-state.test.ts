import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { UnpaidTypedStore } from './unpaid-typed-state.ts';

const choices = { registered: false, accounts: [{ code: '200', name: 'Sales', type: 'income', role: null }], taxCodes: [] };

function books(status = 200) {
  const asked: string[] = [];
  const api = new Api(async (path) => {
    asked.push(path);
    return Response.json(status === 200 ? { ...choices, registered: path.includes('2026') } : { error: { code: 'internal' } }, { status });
  });
  return { store: new UnpaidTypedStore(api, 'NZD'), asked };
}

test('the accounts and codes are those of the latest date, also when an earlier answer comes later', async () => {
  const answers: (() => void)[] = [];
  const api = new Api((path) => new Promise((answer) => answers.push(() => answer(Response.json({ ...choices, registered: path.endsWith('2026-03-12') })))));
  const store = new UnpaidTypedStore(api, 'NZD');
  const first = store.load();
  const second = store.date('2026-03-12');
  const file = store.file(2);
  answers[1]!();
  await second;
  answers[0]!();
  await first;
  const offered = store.offered();
  assert.deepEqual([offered.kind, offered.kind === 'ready' && offered.choices.registered], ['ready', true]);
  assert.ok(await file);
});

test('a file asked for while the codes of a new date are read waits for them', async () => {
  let answer = () => {};
  const api = new Api(
    (path) =>
      new Promise((done) => {
        const reply = () => done(Response.json({ ...choices, registered: path.includes('date') }));
        if (path.includes('date')) answer = reply;
        else reply();
      }),
  );
  const store = new UnpaidTypedStore(api, 'NZD');
  await store.load();
  store.line(1, { taxCode: 'zero_sale' });
  void store.date('2026-03-12');
  const file = store.file(2);
  answer();
  assert.match(await (await file)!.text(), /"zero_sale"/);
});

test('changing what it is drops the codes, and clearing keeps kind and currency', async () => {
  const { store } = books();
  await store.load();
  store.line(1, { taxCode: 'zero_sale', tax: '1', supplyInfo: 'held', amount: '5' });
  store.kind('bill');
  assert.deepEqual(store.item().lines, [{ key: 1, description: '', account: '', taxCode: '', amount: '5', tax: null, supplyInfo: '' }]);
  store.change({ currency: 'USD', party: 'Example Supplier' });
  const added = store.addLine();
  assert.equal(store.item().lines.length, 2);
  store.removeLine(added);
  assert.equal(store.changed(), true);
  store.clear();
  assert.deepEqual([store.changed(), store.item().kind, store.item().currency, store.item().lines.length], [false, 'bill', 'USD', 1]);
  assert.match(await (await store.file(2))!.text(), /^kind,number,party,date/);
});

test('accounts that cannot be read are said, not left loading', async () => {
  const { store } = books(500);
  await store.load();
  assert.equal(store.offered().kind, 'failed');
});
