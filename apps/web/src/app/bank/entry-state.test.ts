import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { EntryStore, type EntryState } from './entry-state.ts';

type Ready = Extract<EntryState, { kind: 'ready' }>;

const money = (amount: string) => ({ amount, currency: 'NZD' });
const choices = { registered: false, taxCodes: [], accounts: [{ code: '4000', name: 'Sales' }], documents: [] };
const plan = { plan: 'seen', date: '2026-03-12', amount: money('500'), entry: [{ code: '4000', name: 'Sales', side: 'credit', amount: money('500') }], tax: [], paid: [], warnings: [], hints: [] };

async function opened(answer: (path: string) => [number, unknown] | undefined = () => undefined, amount = 500n) {
  const sent: [string, unknown][] = [];
  const api = new Api(async (path, init) => {
    sent.push([path, init.body ? JSON.parse(String(init.body)) : undefined]);
    const [status, body] = answer(path) ?? [200, path.endsWith('choices') ? choices : path.endsWith('plan') ? plan : { coding: { state: 'pending' } }];
    return new Response(JSON.stringify(body), { status });
  });
  const entry = new EntryStore(api, { id: 'b', amount, decimals: 2, text: 'Direct credit' });
  await entry.load();
  return { entry, sent, ready: () => entry.state() as Ready };
}

const refusal = (status: number, ...details: { code: string; row?: number }[]): [number, unknown] => [status, { error: { code: 'refused', requestId: 'r', details } }];

test('what will be booked is shown first, and booking sends the plan that was seen', async () => {
  const { entry, sent, ready } = await opened(undefined, -500n);
  assert.equal(ready().parts[0]?.amount, '5.00');
  entry.change(0, { pays: { account: '4000' } });
  assert.equal(await entry.go(), false);
  assert.equal(ready().plan?.plan, 'seen');
  assert.equal(await entry.go(), true);
  assert.deepEqual(sent.at(-1), ['/api/bank/lines/b/coding', { parts: [{ account: '4000', amount: '-5.00' }], plan: 'seen' }]);
});

test('nothing is sent while a part is unfinished, and a change drops the plan', async () => {
  const { entry, sent, ready } = await opened();
  await entry.go();
  assert.deepEqual(ready().problems, ['Part 1: choose an account or a document.']);
  assert.equal(sent.length, 1);
  entry.change(0, { pays: { account: '4000' } });
  await entry.go();
  entry.change(0, { amount: '4' });
  assert.equal(ready().plan, undefined);
  entry.split();
  assert.equal(ready().parts[1]?.amount, '1.00');
  entry.remove(1);
  entry.remove(0);
  assert.equal(ready().parts.length, 1);
});

test('a changed plan is looked at again, and a save with no answer can be pressed again', async () => {
  let save: [number, unknown] = refusal(409, { code: 'plan_changed' });
  const { entry, ready } = await opened((path) => (path.endsWith('/coding') ? save : undefined));
  entry.change(0, { pays: { account: '4000' } });
  await entry.go();
  assert.equal(await entry.go(), false);
  assert.equal(ready().plan, undefined);
  assert.match(ready().problems[0]!, /^What would be booked has changed/);
  await entry.go();
  save = [502, {}];
  assert.equal(await entry.go(), false);
  assert.equal(ready().plan?.plan, 'seen');
  assert.match(ready().problems[0]!, /a line is never booked twice/);
});

test('refusals name their part, and choices that are not as agreed stop the form', async () => {
  const refused = await opened((path) => (path.endsWith('plan') ? refusal(422, { code: 'unknown_account', row: 1 }, { code: 'sum' }) : undefined));
  refused.entry.change(0, { pays: { account: '1' } });
  await refused.entry.go();
  assert.deepEqual(refused.ready().problems, ['Part 1: no account has this code.', 'The parts do not add up to the line.']);
  const wrong = await opened(() => [200, { ...choices, taxCodes: [{ code: 'x', label: 'x', reasons: [] }] }]);
  assert.equal(wrong.entry.state().kind, 'failed');
});

test('a plan with a figure that is not minor units is not shown, and what is left over is said', async () => {
  const wrong = await opened((path) => (path.endsWith('plan') ? [200, { ...plan, amount: money('5.00') }] : undefined));
  wrong.entry.change(0, { pays: { account: '4000' } });
  await wrong.entry.go();
  assert.equal(wrong.ready().plan, undefined);
  wrong.entry.change(0, { amount: '4.99' });
  await wrong.entry.go();
  assert.deepEqual(wrong.ready().problems, ['The parts do not add up to the line: 0.01 is left.']);
});

test('an answer that does not say the line is on its way is not taken as booked', async () => {
  const { entry, ready } = await opened((path) => (path.endsWith('/coding') ? [200, { coding: { key: 'k', state: 'refused' } }] : undefined));
  entry.change(0, { pays: { account: '4000' } });
  await entry.go();
  assert.equal(await entry.go(), false);
  assert.ok(ready().problems.length);
});
