import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { badDebtStopped, BadDebtStore, gstWords } from './bad-debt-state.ts';

const invoice = '1f0c0000-0000-4000-8000-000000000001';
const debt = '1f0c0000-0000-4000-8000-000000000009';

const answering = (...answers: [status: number, body: unknown][]) => {
  const sent: { url: string; body: unknown }[] = [];
  const api = new Api(async (url, init) => {
    sent.push({ url, body: init?.body && JSON.parse(String(init.body)) });
    const [status, body] = answers.shift()!;
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  });
  return { api, sent };
};

const money = (amount: string) => ({ amount, currency: 'NZD' });
const plan = {
  most: money('11500'),
  entries: [{ account: { code: '5710', name: 'Bad debts' }, side: 'debit', amount: money('11500') }],
  gross: money('11500'),
  tax: money('1500'),
  gstClaimed: money('1500'),
};

const filled = (api: Api) => {
  const store = new BadDebtStore(api, debt);
  store.date.set('2026-08-10');
  store.account.set('5710');
  store.reason.set(' Customer closed down ');
  return store;
};

test('nothing is booked before the preview is shown and the question answered', async () => {
  const { api, sent } = answering([200, plan], [200, {}]);
  const store = filled(api);
  assert.equal(await store.book(invoice, 2), 'here');
  await store.check(invoice, 2);
  assert.equal(store.step(), 'asking');
  assert.equal(await store.book(invoice, 2), 'done');
  assert.deepEqual(sent, [
    { url: `/api/sales/invoices/${invoice}/bad-debts/plan`, body: { date: '2026-08-10', account: '5710' } },
    { url: `/api/sales/invoices/${invoice}/bad-debts`, body: { id: debt, date: '2026-08-10', account: '5710', amount: '11500', reason: 'Customer closed down' } },
  ]);
});

test('a figure changed after the question is not booked on the old preview', async () => {
  const { api, sent } = answering([200, plan]);
  const store = filled(api);
  await store.check(invoice, 2);
  store.amount.set('57.50');
  assert.equal(await store.book(invoice, 2), 'here');
  assert.equal(sent.length, 1);
});

test('a write-off dated in a locked period is booked on the day the preview names', async () => {
  const { api, sent } = answering([200, { ...plan, moved: { bookedOn: '2026-09-01' } }], [200, {}]);
  const store = filled(api);
  await store.check(invoice, 2);
  assert.equal(await store.book(invoice, 2), 'done');
  assert.equal(sent[1]!.url, `/api/sales/invoices/${invoice}/bad-debts?bookOn=2026-09-01`);
});

test('an answer that arrives after a newer question is not shown', async () => {
  const answers: ((response: Response) => void)[] = [];
  const store = filled(new Api(() => new Promise<Response>((resolve) => answers.push(resolve))));
  const answer = (of: number, gross: string) => answers[of]!(Response.json({ ...plan, gross: money(gross) }));
  const older = store.look(invoice, 2);
  store.amount.set('57.50');
  const newer = store.look(invoice, 2);
  answer(1, '5750');
  await newer;
  answer(0, '11500');
  await older;
  const shown = store.preview();
  assert.equal(shown.kind === 'ready' && shown.plan.gross.amount, '5750');
});

test('a part is sent in minor units', async () => {
  const { api, sent } = answering([200, plan]);
  const store = filled(api);
  store.amount.set('57.50');
  await store.look(invoice, 2);
  assert.deepEqual(sent[0]!.body, { date: '2026-08-10', account: '5710', amount: '5750' });
});

test('what is missing is said before anything is sent', async () => {
  const { api, sent } = answering();
  const said = async (change: (store: BadDebtStore) => void) => {
    const store = filled(api);
    change(store);
    await store.check(invoice, 2);
    return store.stopped();
  };
  assert.equal(await said((store) => store.date.set('')), 'Say the day you wrote it off.');
  assert.equal(await said((store) => store.account.set('')), 'Choose the expense account.');
  assert.match(await said((store) => store.amount.set('0')), /above zero/);
  assert.equal(await said((store) => store.reason.set(' ')), 'Say why it will not be paid.');
  assert.equal(sent.length, 0);
});

test('GST is claimed back only where it was counted', () => {
  const figure = (amount: string) => `<${amount}>`;
  assert.match(gstWords({ tax: money('1500'), gstClaimed: money('1500') }, figure, '10 Aug'), /^GST of <1500> is claimed back in the GST return that covers 10 Aug\./);
  assert.match(gstWords({ tax: money('1500'), gstClaimed: money('0') }, figure, '10 Aug'), /^No GST comes back: the <1500> of GST in this amount was never counted/);
  assert.equal(
    gstWords({ tax: money('0'), gstClaimed: money('0') }, figure, '10 Aug'),
    'There is no GST in this amount. If money comes later, take the write-off back on the invoice, then match the payment to the invoice as usual. If you wrote it off in an earlier financial year, close the books for that year first.',
  );
  assert.match(gstWords({ tax: money('1500'), gstClaimed: money('1500') }, figure, '10 Aug'), /If money comes later, its GST belongs to the period it comes in, and that cannot be recorded on this page yet: do not take the write-off back for it\.$/);
});

test('on an invoice in another currency each GST figure says its currency', () => {
  const figure = (amount: string) => `<${amount}>`;
  const usd = (amount: string) => ({ amount, currency: 'USD' });
  assert.match(gstWords({ tax: usd('4500'), gstClaimed: money('7200') }, figure, '10 Aug'), /^GST of NZD <7200> is claimed back/);
  assert.match(gstWords({ tax: usd('4500'), gstClaimed: money('0') }, figure, '10 Aug'), /^No GST comes back: the USD <4500> of GST/);
});

test('a refusal is said in words', () => {
  const refused = (code: string, value = '') => new ApiError(400, 'refused', '', [{ code, value }]);
  const said = (error: ApiError) => badDebtStopped(error, 2, 'unsure', 'done');
  assert.equal(said(refused('write_off_amount', '11500')), 'At most 115.00 can be written off on this invoice now.');
  assert.equal(said(refused('write_off_amount', '0')), 'Nothing is left to write off.');
  assert.match(said(refused('not-built')), /cannot be written off here yet/);
  assert.equal(said(refused('other')), 'done');
});

test('after a locked day the preview is asked again, and a lost answer is sent again under the same id', async () => {
  const locked = { code: 'conflict', message: '', details: [{ code: 'period_locked', value: '2026-09-01' }] };
  const { api, sent } = answering([200, plan], [500, {}], [409, { error: locked }], [200, plan]);
  const store = filled(api);
  await store.check(invoice, 2);
  assert.equal(await store.book(invoice, 2), 'here');
  assert.match(store.stopped(), /may not have been booked/);
  await store.check(invoice, 2);
  assert.equal(await store.book(invoice, 2), 'here');
  assert.deepEqual(sent[2]!.body, sent[1]!.body);
  await store.check(invoice, 2);
  assert.equal(sent.length, 4);
});

test('an amount of more than 15 digits is not sent', async () => {
  const { api, sent } = answering();
  const store = filled(api);
  store.amount.set('10000000000000.00');
  await store.check(invoice, 2);
  assert.equal(store.stopped(), 'That amount is too large.');
  assert.equal(sent.length, 0);
});
