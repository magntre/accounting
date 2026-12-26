import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { codingProblems, exchangeText } from './coding-texts.ts';
import { EntryStore, payeeName, type EntryState } from './entry-state.ts';

type Ready = Extract<EntryState, { kind: 'ready' }>;

const money = (amount: string) => ({ amount, currency: 'NZD' });
const choices = { registered: false, taxCodes: [], accounts: [{ code: '4000', name: 'Sales' }], documents: [] };
const plan = { plan: 'seen', date: '2026-03-12', amount: money('500'), entry: [{ code: '4000', name: 'Sales', side: 'credit', amount: money('500') }], tax: [], paid: [], warnings: [], hints: [], rate: null, contact: null, note: null };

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
  assert.equal(await entry.go(), 'stays');
  assert.equal(ready().plan?.plan, 'seen');
  assert.equal(await entry.go(), 'booked');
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
  assert.equal(await entry.go(), 'stays');
  assert.equal(ready().plan, undefined);
  assert.match(ready().problems[0]!, /^What would be booked has changed/);
  await entry.go();
  save = [502, {}];
  assert.equal(await entry.go(), 'stays');
  assert.equal(ready().plan?.plan, 'seen');
  assert.match(ready().problems[0]!, /a line is never booked twice/);
});

test('a reversal the books hold another entry for says nothing was taken back', () => {
  assert.match(codingProblems(new ApiError(400, 'refused', 'r', [{ code: 'conflicted' }]), false)[0]!, /^Nothing was taken back/);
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
  assert.equal(await entry.go(), 'stays');
  assert.ok(ready().problems.length);
});

test('a line that is no longer to code is said to be gone, with the reason', async () => {
  for (const [code, words] of [['coded', 'This line is coded already.'], ['held', 'This line is held as a possible duplicate.'], ['gone', 'The bank no longer has this line.'], ['excluded', 'This line is left out.'], ['no_line', 'This line is no longer there.']]) {
    const { entry } = await opened((path) => (path.endsWith('plan') ? refusal(409, { code: code! }) : undefined));
    entry.change(0, { pays: { account: '4000' } });
    assert.deepEqual(await entry.go(), { gone: words });
  }
});

test('a refused booking drops the plan, reads the choices again and says what changed', async () => {
  const invoice = { id: 'i', kind: 'invoice', number: 'INV-9', party: 'A customer', date: '2026-03-01', outstanding: money('500') };
  const account = { code: '4000', name: 'Sales', role: null as string | null };
  let current = { registered: true, taxCodes: [{ code: 'outside', direction: 'none', label: 'Outside GST', supplyInfo: false, reasons: [] }], accounts: [account], documents: [invoice] };
  let save = refusal(400, { code: 'outstanding', row: 1 });
  const { entry, ready } = await opened((path) => (path.endsWith('choices') ? [200, current] : path.endsWith('/coding') ? save : undefined));
  entry.change(0, { pays: { document: 'i' }, find: 'before' });
  await entry.go();
  current = { ...current, documents: [{ ...invoice, outstanding: money('400') }] };
  await entry.go();
  assert.equal(ready().plan, undefined);
  assert.deepEqual(ready().problems, ['Part 1: this does not fit what is still owed on the document.']);
  assert.match(ready().parts[0]!.find, /INV-9.*4\.00 open$/);
  entry.change(0, { pays: { account: '4000' }, tax: 'standard_sale' });
  await entry.go();
  current = { ...current, accounts: [{ ...account, role: 'gateway_clearing' }] };
  save = refusal(400, { code: 'account', row: 1 });
  await entry.go();
  assert.deepEqual(ready().problems, ['Part 1: this account takes only the tax code Outside GST.']);
  entry.change(0, { tax: 'outside' });
  await entry.go();
  await entry.go();
  assert.deepEqual(ready().problems, ['Part 1: this account cannot be used here.']);
});

test('a payee and a note are sent with both steps, filled in from a line that reads the same, and a change drops the plan', async () => {
  const last = { contact: { id: 'c', name: 'Harbour Supplies' } };
  const { entry, sent, ready } = await opened((path) => (path.endsWith('choices') ? [200, { ...choices, last }] : undefined));
  assert.equal(payeeName(ready()), 'Harbour Supplies');
  entry.change(0, { pays: { account: '4000' } });
  await entry.go();
  entry.describe({ note: ' March ' });
  assert.equal(ready().plan, undefined);
  await entry.go();
  await entry.go();
  const about = { parts: [{ account: '4000', amount: '5.00' }], contact: { name: 'Harbour Supplies' }, note: 'March' };
  assert.deepEqual(sent.slice(-2).map(([, body]) => body), [about, { ...about, plan: 'seen' }]);
});

test('paying a document takes its party, unless a name was typed', async () => {
  const documents = [{ id: 'i', kind: 'invoice', number: 'INV-1', party: 'Kowhai Cafe', date: '2026-03-01', outstanding: money('500') }];
  const last = { contact: { id: 'c', name: 'Harbour Supplies' } };
  const { entry, sent, ready } = await opened((path) => (path.endsWith('choices') ? [200, { ...choices, documents, last }] : undefined));
  entry.change(0, { pays: { document: 'i' } });
  assert.equal(payeeName(ready()), 'Kowhai Cafe');
  await entry.go();
  assert.deepEqual((sent.at(-1)![1] as { contact: unknown }).contact, { name: 'Kowhai Cafe' });
  entry.change(0, { pays: { account: '4000' } });
  assert.equal(payeeName(ready()), 'Harbour Supplies');
  entry.describe({ payee: '' });
  await entry.go();
  assert.equal((sent.at(-1)![1] as { contact?: unknown }).contact, undefined);
  entry.describe({ payee: 'Someone else' });
  entry.change(0, { pays: { document: 'i' } });
  assert.equal(payeeName(ready()), 'Someone else');
});

test('parts paying different parties take no name', async () => {
  const bill = (id: string, party: string) => ({ id, kind: 'bill', number: id, party, date: '2026-03-01', outstanding: money('200') });
  const { entry, ready } = await opened((path) => (path.endsWith('choices') ? [200, { ...choices, documents: [bill('a', 'Kowhai Cafe'), bill('b', 'Harbour Supplies')] }] : undefined));
  entry.change(0, { pays: { document: 'a' } });
  entry.split();
  entry.change(1, { pays: { document: 'b' } });
  assert.equal(payeeName(ready()), '');
});

test('a name and a note left blank are not sent', async () => {
  const { entry, sent } = await opened(() => undefined);
  entry.change(0, { pays: { account: '4000' } });
  entry.describe({ payee: '  ', note: ' ' });
  await entry.go();
  assert.deepEqual(sent.at(-1)![1], { parts: [{ account: '4000', amount: '5.00' }] });
});

test('a plan with a new payee and a rate is read, and one with a note that is not words is not', async () => {
  const rate = { quoted: '1.0950', quote: 'home_per_foreign', date: '2026-03-12', source: 'a source' };
  let answer: object = { ...plan, rate, contact: { id: null, name: 'A new name' } };
  const { entry, ready } = await opened((path) => (path.endsWith('plan') ? [200, answer] : undefined));
  entry.change(0, { pays: { account: '4000' } });
  await entry.go();
  assert.equal(ready().plan?.contact?.name, 'A new name');
  assert.deepEqual(ready().plan?.rate, rate);
  answer = { ...plan, note: 5 };
  entry.describe({ note: 'March' });
  await entry.go();
  assert.equal(ready().plan, undefined);
  assert.notDeepEqual(ready().problems, []);
});

test('the rate is said the way round it was quoted', () => {
  const rate = { quoted: '0.5500', quote: 'foreign_per_home' as const, date: '2026-03-12', source: 'a source' };
  assert.equal(exchangeText(rate, 'EUR', 'NZD', 2026), 'Exchange rate of 12 Mar: 1 NZD = 0.5500 EUR (a source).');
  assert.equal(exchangeText({ ...rate, quote: 'home_per_foreign' }, 'EUR', 'NZD', 2026), 'Exchange rate of 12 Mar: 1 EUR = 0.5500 NZD (a source).');
  for (const [quoted, shown] of [['1.09500000', '1.0950'], ['1.00000000', '1.0000'], ['0.58123400', '0.581234'], ['2', '2.0000']]) {
    assert.ok(exchangeText({ ...rate, quoted: quoted! }, 'EUR', 'NZD', 2026).includes(`= ${shown} EUR`));
  }
});

test('a line in a locked period is booked on the day that was shown', async () => {
  const moved = { bookedOn: '2026-04-01' };
  const { entry, sent } = await opened((path) => (path.endsWith('plan') ? [200, { ...plan, moved }] : undefined));
  entry.change(0, { pays: { account: '4000' } });
  await entry.go();
  assert.equal(await entry.go(), 'booked');
  assert.equal(sent.at(-1)![0], '/api/bank/lines/b/coding?bookOn=2026-04-01');
});
