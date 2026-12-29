import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { ConversionStore, type ConversionState } from './conversion-state.ts';

type Ready = Extract<ConversionState, { kind: 'ready' }>;

const money = (amount: string, currency = 'NZD') => ({ amount, currency });
const side = { line: 'two', date: '2026-03-12', amount: money('-170000'), text: 'Sent' };
const plan = { plan: 'seen', date: '2026-03-12', home: 'NZD', sold: money('170000'), bought: money('100000', 'USD'), entry: [{ code: '1000', name: 'Everyday', side: 'credit', amount: money('170000') }], rate: null };

async function opened(refusals: Record<string, string> = {}) {
  const sent: [string, unknown][] = [];
  const api = new Api(async (path, init) => {
    sent.push([path, init.body ? JSON.parse(String(init.body)) : undefined]);
    const kind = path.includes('/sides') ? 'sides' : path.includes('/plan') ? 'plan' : 'save';
    const code = refusals[kind];
    if (code) return new Response(JSON.stringify({ error: { code: 'refused', requestId: 'r', details: [{ code, value: 'USD' }] } }), { status: 409 });
    return new Response(JSON.stringify({ sides: { sides: [side], more: false }, plan, save: { coding: { state: 'pending' } } }[kind]));
  });
  const store = new ConversionStore(api, 'one', '1100');
  await store.load();
  return { store, sent, ready: () => store.state() as Ready };
}

test('nothing is chosen until a line is pressed, and booking sends the line and the plan that were seen', async () => {
  const { store, sent, ready } = await opened();
  assert.equal(ready().chosen, undefined);
  assert.equal(await store.book(), undefined);
  await store.choose('two');
  assert.equal(ready().plan?.plan, 'seen');
  assert.equal(await store.book(), 'pending');
  assert.deepEqual(sent.map(([path]) => path), ['/api/bank/lines/one/conversion/sides?account=1100', '/api/bank/lines/one/conversion/plan', '/api/bank/lines/one/conversion']);
  assert.deepEqual(sent.at(-1)?.[1], { other: 'two', plan: 'seen' });
});

test('a refused plan says why and names the currency without a rate, and there is nothing to book', async () => {
  const { store, ready } = await opened({ plan: 'no_rate' });
  await store.choose('two');
  assert.deepEqual([ready().plan, ready().unrated, ready().problems.length, ready().busy], [undefined, ['USD'], 1, false]);
  assert.equal(await store.book(), undefined);
});

test('a booking still on its way is waited for, another refusal is not', async () => {
  const waiting = await opened({ plan: 'unsettled' });
  await waiting.store.choose('two');
  assert.equal(waiting.ready().waiting, true);
  const refused = await opened({ plan: 'no_rate' });
  await refused.store.choose('two');
  assert.equal(refused.ready().waiting, false);
});

test('a conversion refused as still on its way drops the plan and is waited for', async () => {
  const { store, ready } = await opened({ save: 'unsettled' });
  await store.choose('two');
  assert.equal(await store.book(), undefined);
  assert.deepEqual([ready().waiting, ready().plan, ready().chosen], [true, undefined, 'two']);
});

test('a plan that changed under the person is dropped, so it is chosen and seen again', async () => {
  const { store, ready } = await opened({ save: 'plan_changed' });
  await store.choose('two');
  assert.equal(await store.book(), undefined);
  assert.deepEqual([ready().plan, ready().chosen, ready().problems.length], [undefined, 'two', 1]);
});
