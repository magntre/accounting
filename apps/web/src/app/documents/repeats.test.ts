import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { repeatList, type BillRepeat } from './repeats-api.ts';
import { RepeatsStore, type Repeats } from './repeats-state.ts';
import { repeatRow } from './repeats-view.ts';

type Ready = Extract<Repeats, { kind: 'ready' }>;

const books = { currency: 'NZD', decimals: 2, today: '2026-08-10' };
const rent: BillRepeat = {
  id: 'r',
  revision: 1,
  stopped: false,
  supplier: 'Harbour Property',
  currency: 'NZD',
  reference: null,
  note: null,
  lines: [{ description: 'Rent', account: '6100', amount: '230000', taxCode: 'standard_purchase', tax: null }],
  day: 1,
  everyMonths: 1,
  first: '2026-07-01',
  last: null,
  dueDays: 14,
};

const answering = (...answers: [number, unknown][]) => {
  const asked: string[] = [];
  const api = new Api(async (path) => {
    asked.push(String(path));
    const [status, body] = answers.shift()!;
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  });
  return { api, asked };
};

test('a repeating bill says how often it comes, from when, its total and whether it still does', () => {
  assert.deepEqual(repeatRow(rent, books), { id: 'r', name: 'Harbour Property', often: 'Monthly on the 1st', span: 'From 1 Jul', total: '2,300.00', state: null });
  const often = [2, 3, 11, 22, 31].map((day) => repeatRow({ ...rent, day, everyMonths: 3 }, books).often);
  assert.deepEqual(often, ['2nd', '3rd', '11th', '22nd', '31st'].map((day) => `Every 3 months on the ${day}`));
  assert.equal(repeatRow({ ...rent, currency: 'USD' }, books).total, '2,300.00 USD');
  assert.equal(repeatRow({ ...rent, lines: [...rent.lines, { ...rent.lines[0]!, amount: null }] }, books).total, '2,300.00 so far');
  assert.deepEqual([repeatRow({ ...rent, last: '2026-08-09' }, books).state, repeatRow({ ...rent, last: '2026-08-10' }, books).state], ['Ended', null]);
  assert.equal(repeatRow({ ...rent, last: '2027-01-01', stopped: true }, books).state, 'Stopped');
  assert.equal(repeatRow({ ...rent, last: '2027-01-01' }, books).span, 'From 1 Jul, until 1 Jan 2027');
});

test('an answer that is not a list of repeating bills is refused', async () => {
  for (const wrong of [{ ...rent, day: '1' }, { ...rent, stopped: undefined }, { ...rent, lines: [{ ...rent.lines[0], amount: 5 }] }, { ...rent, dueDays: '14' }, { ...rent, revision: '1' }, { ...rent, supplier: null }, { ...rent, first: undefined }, { ...rent, last: 5 }]) {
    await assert.rejects(repeatList(answering([200, { repeats: [wrong] }]).api), (error) => error instanceof ApiError && error.code === 'bad_answer');
  }
});

test('an answer without a list is refused', async () => {
  for (const wrong of [{}, { repeats: null }]) {
    await assert.rejects(repeatList(answering([200, wrong]).api), (error) => error instanceof ApiError && error.code === 'bad_answer');
  }
});

test('a second press while a stop is being sent neither sends again nor closes the question', async () => {
  const { api, asked } = answering([200, { repeats: [rent] }], [200, {}]);
  const store = new RepeatsStore(api);
  await store.load();
  store.ask('r');
  const sending = store.stop();
  await store.stop();
  store.ask(null);
  assert.equal(store.stopping()?.step, 'sending');
  await sending;
  assert.equal(asked.length, 2);
});

test('a repeating bill is stopped only after being asked, and stays listed as stopped', async () => {
  const { api, asked } = answering([200, { repeats: [rent] }], [500, {}], [200, {}]);
  const store = new RepeatsStore(api);
  await store.load();
  await store.stop();
  assert.equal(asked.length, 1);
  store.ask('r');
  await store.stop();
  assert.equal(store.stopping()?.step, 'failed');
  assert.equal((store.list() as Ready).repeats[0]!.stopped, false);
  await store.stop();
  assert.equal(store.stopping(), null);
  assert.equal((store.list() as Ready).repeats[0]!.stopped, true);
  assert.deepEqual(asked.slice(1), ['/api/purchases/repeats/r/stop', '/api/purchases/repeats/r/stop']);
});
