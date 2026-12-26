import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { paymentLines } from './documents-view.ts';
import { notPaid, notTakenBack, otherAccounts, otherWay, whatItDoes, PaidOtherStore, TakeBackStore } from './paid-other-state.ts';

const bill = '1f0c0000-0000-4000-8000-000000000002';
const id = '1f0c0000-0000-4000-8000-000000000009';
const accounts = [
  { code: '900', name: 'Director loan', type: 'liability' as const, role: null },
  { code: '950', name: 'Owner funds', type: 'equity' as const, role: null },
  { code: '820', name: 'GST', type: 'liability' as const, role: 'tax' },
  { code: '400', name: 'Office costs', type: 'expense' as const, role: null },
  { code: '1100', name: 'Cash box', type: 'asset' as const, role: null },
];
const refused = (code: string, value?: string) => new ApiError(422, 'refused', '', [{ code, ...(value && { value }) }]);

const answering = (...answers: [status: number, body: unknown][]) => {
  const sent: { url: string; body: unknown }[] = [];
  const api = new Api(async (url, init) => {
    sent.push({ url, body: init?.body && JSON.parse(String(init.body)) });
    const [status, body] = answers.shift()!;
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  });
  return { api, sent };
};

const filled = (api: Api) => {
  const store = new PaidOtherStore(api, id);
  store.account.set('900');
  store.date.set('2026-07-31');
  store.amount.set('115.00');
  return store;
};

test('only equity and liability accounts of your own are offered, and the sentence names what moves', () => {
  const offered = otherAccounts({ accounts });
  assert.deepEqual(offered.map(({ label }) => label), ['900 Director loan', '950 Owner funds']);
  assert.equal(whatItDoes('115', offered[0], 'Harbour Supplies', '31 Jul', 2), 'Takes 115.00 off what you owe Harbour Supplies and adds it to 900 Director loan, on 31 Jul.');
  assert.match(whatItDoes('115', offered[0], 'Harbour Supplies', '31 Jul', 2, '1 Aug')!, /, on 31 Jul, booked on 1 Aug\.$/);
  for (const amount of ['', '0', 'abc']) assert.equal(whatItDoes(amount, offered[0], 'Harbour Supplies', '31 Jul', 2), undefined);
  assert.equal(whatItDoes('115', undefined, 'Harbour Supplies', '31 Jul', 2), undefined);
});

test('a payment in a locked period is sent again with the first open day', async () => {
  const locked = { error: { code: 'refused', details: [{ code: 'period_locked', value: '2026-08-01' }] } };
  const { api, sent } = answering([400, locked], [200, { id }]);
  const store = filled(api);
  assert.equal(await store.send(bill, 2, 2026), 'here');
  assert.equal(await store.send(bill, 2, 2026), 'done');
  const body = { id, date: '2026-07-31', account: '900', amount: '11500' };
  assert.deepEqual(sent, [
    { url: `/api/purchases/bills/${bill}/paid-other`, body },
    { url: `/api/purchases/bills/${bill}/paid-other?bookOn=2026-08-01`, body },
  ]);
});

test('a refusal is put in words, and an answer that never came can be sent again', () => {
  assert.match(notPaid(refused('bad_date'), 2026).said, /after your opening date/);
  assert.match(notPaid(refused('not-built'), 2026).said, /from a bank line/);
  assert.match(notPaid(new ApiError(0, 'unreachable', ''), 2026).said, /only recorded once/);
  assert.match(notTakenBack(new ApiError(0, 'unreachable', ''), 2026).said, /only taken back once/);
  assert.match(notTakenBack(refused('not_booked'), 2026).said, /try again shortly/);
});

test('a payment is taken back by its id, and only a booked one of your own money offers it', async () => {
  const { api, sent } = answering([200, { id }]);
  assert.equal(await new TakeBackStore(api).send(bill, id, 2026), 'done');
  assert.equal(sent[0]!.url, `/api/purchases/bills/${bill}/paid-other/${id}/undo`);
  const paid = { date: '2026-07-22', amount: { amount: '11500', currency: 'NZD' }, id };
  const payments = [
    { ...paid, from: 'other' as const, booked: 'booked' as const },
    { ...paid, from: 'other' as const, booked: 'pending' as const },
    { ...paid, from: 'bank' as const, booked: 'booked' as const },
  ];
  const lines = paymentLines({ payments, decimals: 2 } as Parameters<typeof paymentLines>[0], 'purchases', { currency: 'NZD', today: '2026-08-10' });
  assert.deepEqual(lines.map(({ takeBack }) => takeBack), [id, undefined, undefined]);
});

test('the form is offered only for an owed bill in the currency of the books, with the permission', () => {
  const bill = { voided: null, booking: { state: 'booked' as const, refusal: null }, owing: { amount: '11500', currency: 'NZD' }, currency: 'NZD', party: 'Harbour Supplies' };
  const session = { currency: 'NZD', decimals: 2, permissions: ['purchases.bills.pay' as const] };
  assert.deepEqual(otherWay(bill, session), { kind: 'open', owing: '11500', decimals: 2, supplier: 'Harbour Supplies' });
  assert.deepEqual(otherWay({ ...bill, currency: 'USD' }, session), { kind: 'foreign', currency: 'USD' });
  assert.equal(otherWay(bill, { ...session, permissions: [] }), undefined);
  assert.equal(otherWay({ ...bill, owing: { amount: '0', currency: 'NZD' } }, session), undefined);
  assert.equal(otherWay({ ...bill, booking: { state: 'refused', refusal: 'x' } }, session), undefined);
  assert.equal(otherWay({ ...bill, voided: { at: '2026-07-11T02:00:00.000Z', reason: 'x', booking: bill.booking } }, session), undefined);
});

test('after a lost answer the same payment is sent again, and an amount that does not read is not sent', async () => {
  const lost = { error: { code: 'internal', requestId: 'r7', details: [] } };
  const exists = { error: { code: 'conflict', details: [{ code: 'payment_exists' }] } };
  const { api, sent } = answering([500, lost], [200, { id }], [409, exists]);
  const store = filled(api);
  for (const amount of ['abc', '12.345', '-1', '0']) {
    store.amount.set(amount);
    assert.equal(await store.send(bill, 2, 2026), 'here');
  }
  assert.equal(sent.length, 0);
  store.amount.set('115');
  const first = store.send(bill, 2, 2026);
  assert.equal(await store.send(bill, 2, 2026), 'here');
  assert.equal(await first, 'here');
  assert.match(store.stopped()!.said, /only recorded once\. Reference: r7$/);
  assert.equal(await store.send(bill, 2, 2026), 'done');
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], sent[1]);
  store.amount.set('20');
  assert.equal(await store.send(bill, 2, 2026), 'here');
  assert.equal((sent[2]!.body as { id: string; amount: string }).amount, '2000');
  assert.match(store.stopped()!.said, /already recorded/);
});
