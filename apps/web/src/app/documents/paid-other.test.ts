import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { waitingForLedger } from './document-view.ts';
import { paymentLines } from './documents-view.ts';
import { BookLeftOutStore, clearingAccounts, notPaid, notRefunded, notTakenBack, notUndone, otherAccounts, otherWay, PaidOtherStore, refundOwed, RefundStore, TakeBackStore, UndoCreditStore } from './paid-other-state.ts';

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

const entry = [{ code: '800', name: 'Bills to pay', side: 'debit', amount: { amount: '11500', currency: 'NZD' } }];
const planned = { date: '2026-07-31', entry, tax: [] };

const filled = (api: Api) => {
  const store = new PaidOtherStore(api, id);
  store.account.set('900');
  store.date.set('2026-07-31');
  store.amount.set('115.00');
  return store;
};

test('only equity and liability accounts of your own are offered', () => {
  assert.deepEqual(otherAccounts({ accounts }).map(({ label }) => label), ['900 Director loan', '950 Owner funds']);
});

test('the booking is shown before it is recorded, on the first open day it names', async () => {
  const { api, sent } = answering([200, { ...planned, moved: { bookedOn: '2026-08-01' } }], [200, { id }]);
  const store = filled(api);
  assert.equal(await store.send(bill, 2, 2026), 'here');
  assert.equal(store.preview().kind, 'ready');
  assert.equal(await store.send(bill, 2, 2026), 'done');
  const body = { id, date: '2026-07-31', account: '900', amount: '11500' };
  assert.deepEqual(sent, [
    { url: `/api/purchases/bills/${bill}/paid-other?dryRun=true`, body },
    { url: `/api/purchases/bills/${bill}/paid-other?bookOn=2026-08-01`, body },
  ]);
});

test('a day locked after it was shown is looked at again, and nothing more is recorded until it is asked for', async () => {
  const locked = { error: { code: 'refused', details: [{ code: 'period_locked', value: '2026-08-01' }] } };
  const { api, sent } = answering([200, planned], [409, locked], [200, { ...planned, moved: { bookedOn: '2026-08-01' } }], [200, { id }]);
  const store = filled(api);
  await store.look(bill, 2, 2026);
  assert.equal(await store.send(bill, 2, 2026), 'here');
  const shown = store.preview();
  assert.equal(shown.kind === 'ready' && shown.plan.moved?.bookedOn, '2026-08-01');
  assert.equal(sent.length, 3);
  assert.equal(await store.send(bill, 2, 2026), 'done');
  assert.equal(sent[3]!.url, `/api/purchases/bills/${bill}/paid-other?bookOn=2026-08-01`);
});

test('books unlocked after it was shown are looked at again, so the old day is not sent a second time', async () => {
  const unlocked = { error: { code: 'refused', details: [{ code: 'book_on' }] } };
  const { api, sent } = answering([200, { ...planned, moved: { bookedOn: '2026-08-01' } }], [400, unlocked], [200, planned], [200, { id }]);
  const store = filled(api);
  await store.look(bill, 2, 2026);
  assert.equal(await store.send(bill, 2, 2026), 'here');
  assert.equal(await store.send(bill, 2, 2026), 'done');
  assert.equal(sent[3]!.url, `/api/purchases/bills/${bill}/paid-other`);
});

test('what was shown is dropped on a change, and a payment already recorded is done', async () => {
  const exists = { error: { code: 'conflict', details: [{ code: 'payment_exists', value: id }] } };
  const { api } = answering([200, planned], [409, exists]);
  const store = filled(api);
  await store.look(bill, 2, 2026);
  store.forget();
  assert.equal(store.preview().kind, 'none');
  assert.equal(await store.send(bill, 2, 2026), 'done');
});

test('a send answered that the payment exists says so and stays on the form', async () => {
  const exists = { error: { code: 'conflict', details: [{ code: 'payment_exists' }] } };
  const { api } = answering([200, planned], [409, exists]);
  const store = filled(api);
  await store.look(bill, 2, 2026);
  assert.equal(await store.send(bill, 2, 2026), 'here');
  assert.match(store.stopped()!.said, /already recorded/);
});

test('an answer that is no longer for what is on the form is not shown or recorded', async () => {
  const { api, sent } = answering([200, planned], [200, planned], [200, planned]);
  const store = filled(api);
  const late = store.look(bill, 2, 2026);
  store.forget();
  await late;
  assert.equal(store.preview().kind, 'none');
  await store.look(bill, 2, 2026);
  store.amount.set('20');
  assert.equal(await store.send(bill, 2, 2026), 'here');
  assert.equal((sent[2]!.body as { amount: string }).amount, '2000');
  assert.ok(sent.every(({ url }) => url.endsWith('?dryRun=true')));
});

test('a preview that fails books nothing, and another payment under the same id is not taken for done', async () => {
  const lost = { error: { code: 'internal', requestId: 'r7', details: [] } };
  const other = { error: { code: 'conflict', details: [{ code: 'payment_exists' }] } };
  const { api, sent } = answering([500, lost], [409, other]);
  const store = filled(api);
  assert.equal(await store.send(bill, 2, 2026), 'here');
  assert.equal(store.preview().kind, 'none');
  assert.match(store.stopped()!.said, /could not be worked out\. Press the button to try again\. Reference: r7$/);
  assert.equal(await store.send(bill, 2, 2026), 'here');
  assert.match(store.stopped()!.said, /already recorded/);
  assert.ok(sent.every(({ url }) => url.endsWith('?dryRun=true')));
});

test('a refusal is put in words, and an answer that never came can be sent again', () => {
  assert.match(notPaid(refused('bad_date'), 2026).said, /after your opening date/);
  assert.match(notPaid(refused('not-built'), 2026).said, /from a bank line/);
  assert.match(notPaid(new ApiError(0, 'unreachable', ''), 2026).said, /only recorded once/);
  assert.match(notTakenBack(new ApiError(0, 'unreachable', ''), 2026).said, /only taken back once/);
  assert.match(notTakenBack(refused('not_booked'), 2026).said, /try again shortly/);
  assert.match(notTakenBack(refused('conflicted'), 2026).said, /trying again does not help/);
});

test('a credit note is undone on the first open day when its own is closed, and a refusal names what is in the way', async () => {
  const closed = { error: { code: 'refused', details: [{ code: 'period_locked', value: '2026-08-01' }] } };
  const { api, sent } = answering([422, closed], [200, { id }]);
  const store = new UndoCreditStore(api);
  const credits = [{ id, number: 'CN-2' }];
  assert.equal(await store.send(bill, 'a', 2026, 'sales', credits), 'here');
  assert.match(store.stopped()!.said, /closed on the day of this credit note.*first open day/);
  assert.equal(await store.send(bill, 'a', 2026, 'sales', credits), 'done');
  assert.deepEqual(sent.map(({ url }) => url), [`/api/sales/invoices/${bill}/credits/a/undo`, `/api/sales/invoices/${bill}/credits/a/undo?bookOn=2026-08-01`]);
  assert.equal(notUndone(refused('later_credit', id), 2026, credits).said, 'Undo credit note CN-2 first: it was entered after this one.');
  assert.match(notUndone(refused('refunded'), 2026, credits).said, /refunded or set off/);
  assert.match(notUndone(refused('paid_since'), 2026, credits).said, /payment since/);
  assert.match(notUndone(refused('not_booked'), 2026, credits).said, /try again shortly/);
  assert.match(notUndone(new ApiError(0, 'unreachable', ''), 2026, credits).said, /only undone once/);
  assert.match(notUndone(new ApiError(0, 'unreachable', ''), 2026, credits, true).said, /only taken back once/);
  assert.match(notUndone(refused('period_locked', '2026-08-01'), 2026, credits, true).said, /day of this write-off/);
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
  const bill = { voided: null, booking: { state: 'booked' as const, refusal: null }, owing: { amount: '11500', currency: 'NZD' }, currency: 'NZD' };
  const session = { currency: 'NZD', decimals: 2, permissions: ['purchases.bills.pay' as const] };
  assert.deepEqual(otherWay(bill, session), { kind: 'open', owing: '11500', decimals: 2 });
  assert.deepEqual(otherWay({ ...bill, currency: 'USD' }, session), { kind: 'foreign', currency: 'USD' });
  assert.equal(otherWay(bill, { ...session, permissions: [] }), undefined);
  assert.equal(otherWay({ ...bill, owing: { amount: '0', currency: 'NZD' } }, session), undefined);
  assert.equal(otherWay({ ...bill, booking: { state: 'refused', refusal: 'x' } }, session), undefined);
  assert.equal(otherWay({ ...bill, voided: { at: '2026-07-11T02:00:00.000Z', reason: 'x', booking: bill.booking } }, session), undefined);
});

test('after a lost answer the same payment is sent again, and an amount that does not read is not sent', async () => {
  const lost = { error: { code: 'internal', requestId: 'r7', details: [] } };
  const { api, sent } = answering([200, planned], [500, lost], [200, { id }]);
  const store = filled(api);
  for (const amount of ['abc', '12.345', '-1', '0']) {
    store.amount.set(amount);
    assert.equal(await store.send(bill, 2, 2026), 'here');
  }
  assert.equal(sent.length, 0);
  store.amount.set('115');
  await store.look(bill, 2, 2026);
  const first = store.send(bill, 2, 2026);
  assert.equal(await store.send(bill, 2, 2026), 'here');
  assert.equal(await first, 'here');
  assert.match(store.stopped()!.said, /only recorded once\. Reference: r7$/);
  assert.equal(await store.send(bill, 2, 2026), 'done');
  assert.equal(sent.length, 3);
  assert.deepEqual(sent[1], sent[2]);
});

test('a press while the booking is still being worked out records nothing and asks no second time', async () => {
  const { api, sent } = answering([200, planned], [200, { id }]);
  const store = filled(api);
  const looking = store.look(bill, 2, 2026);
  assert.equal(await store.send(bill, 2, 2026), 'here');
  assert.equal(store.preview().kind, 'ready');
  await looking;
  assert.equal(await store.send(bill, 2, 2026), 'done');
  assert.equal(sent.length, 2);
});

test('a payment whose reversal is on its way says so and offers no second take back', () => {
  const payments = [{ date: '2026-07-22', amount: { amount: '11500', currency: 'NZD' }, id, from: 'other' as const, booked: 'booked' as const, undoing: true as const }];
  const [line] = paymentLines({ payments, decimals: 2 }, 'purchases', { currency: 'NZD', today: '2026-08-10' });
  assert.equal(line!.takeBack, undefined);
  assert.match(line!.state, /^Being taken back/);
});

test('a page is looked at again while the ledger has something of it to answer for', () => {
  const settled = { booking: { state: 'booked' as const, refusal: null }, voided: null, payments: [], credits: [] };
  const paid = { date: '2026-07-22', amount: { amount: '11500', currency: 'NZD' }, from: 'other' as const, bankLine: null, refusal: null };
  assert.equal(waitingForLedger(settled), false);
  assert.equal(waitingForLedger({ ...settled, payments: [{ ...paid, booked: 'booked' }] }), false);
  assert.equal(waitingForLedger({ ...settled, payments: [{ ...paid, booked: 'pending' }] }), true);
  assert.equal(waitingForLedger({ ...settled, payments: [{ ...paid, booked: 'booked', undoing: true }] }), true);
  assert.equal(waitingForLedger({ ...settled, booking: { state: 'pending', refusal: null } }), true);
  assert.equal(waitingForLedger({ ...settled, voided: { at: '2026-07-22T00:00:00Z', reason: 'Twice', booking: { state: 'pending', refusal: null } } }), true);
  const nothing = { amount: '0', currency: 'NZD' };
  const credit = { id, number: 'CN-1', date: '2026-07-22', reason: 'Returned', amount: nothing, tax: nothing, booked: 'pending' as const };
  assert.equal(waitingForLedger({ ...settled, credits: [credit] }), true);
});

test('a refund is offered for what an invoice owes back, in its own currency', () => {
  const invoice = { actions: ['refund' as const], owing: { amount: '-5000', currency: 'NZD' }, currency: 'NZD', sent: false };
  const session = { currency: 'NZD', decimals: 2 };
  assert.deepEqual(refundOwed(invoice, session), { amount: '5000', decimals: 2, sent: false, currency: 'NZD' });
  assert.equal(refundOwed({ ...invoice, actions: [] }, session), undefined);
  assert.equal(refundOwed({ ...invoice, currency: 'USD' }, session)?.currency, 'USD');
  assert.equal(refundOwed({ ...invoice, currency: 'JPY' }, session), undefined);
  assert.equal(refundOwed({ ...invoice, owing: { amount: '0', currency: 'NZD' } }, session), undefined);
  assert.deepEqual(clearingAccounts({ accounts: [...accounts, { code: '620', name: 'Card clearing', type: 'asset', role: 'gateway_clearing' }] }), [{ code: '620', label: '620 Card clearing' }]);
});

test('a refund is shown before it is recorded out of a clearing account, and again on the open day after a locked one', async () => {
  const locked = { error: { code: 'refused', details: [{ code: 'period_locked', value: '2026-08-01' }] } };
  const moved = { ...planned, moved: { bookedOn: '2026-08-01' }, warnings: ['The gateway clearing account goes below zero.'] };
  const { api, sent } = answering([200, planned], [409, locked], [200, moved], [200, { id }]);
  const store = new RefundStore(api, id);
  store.date.set('2026-07-31');
  store.amount.set('50.00');
  assert.equal(await store.send(bill, 2, 2026), 'here');
  assert.equal(sent.length, 0);
  store.account.set('620');
  assert.equal(await store.send(bill, 2, 2026), 'here');
  assert.equal(await store.send(bill, 2, 2026), 'here');
  assert.equal(await store.send(bill, 2, 2026), 'done');
  const body = { id, date: '2026-07-31', account: '620', amount: '5000' };
  assert.deepEqual(sent, [
    { url: `/api/sales/invoices/${bill}/refunds?dryRun=true`, body },
    { url: `/api/sales/invoices/${bill}/refunds`, body },
    { url: `/api/sales/invoices/${bill}/refunds?dryRun=true`, body },
    { url: `/api/sales/invoices/${bill}/refunds?bookOn=2026-08-01`, body },
  ]);
});

test('a refund is refused and taken back in the words of an invoice', async () => {
  assert.match(notRefunded(refused('outstanding'), 2026).said, /owed back on this invoice/);
  assert.match(notRefunded(refused('not_owed'), 2026).said, /No money is owed back/);
  assert.match(notRefunded(refused('no_rate'), 2026).said, /Add the rate in Settings, Exchange rates\./);
  assert.match(notTakenBack(new ApiError(500, 'internal', ''), 2026, 'sales').said, /only taken back once/);
  assert.match(notTakenBack(new ApiError(400, 'bad_request', ''), 2026, 'sales').said, /^The refund was not taken back/);
  const { api, sent } = answering([200, { id }]);
  assert.equal(await new TakeBackStore(api).send(bill, id, 2026, 'sales'), 'done');
  assert.equal(sent[0]!.url, `/api/sales/invoices/${bill}/refunds/${id}/undo`);
});

test('leaving a field unchanged keeps the booking shown and asks nothing again', async () => {
  const { api, sent } = answering([200, planned]);
  const store = filled(api);
  await store.look(bill, 2, 2026);
  await store.look(bill, 2, 2026);
  assert.equal(store.preview().kind, 'ready');
  assert.equal(sent.length, 1);
});

test('a payment booked after all on closed books is offered for the first open day', async () => {
  const closed = { error: { code: 'refused', details: [{ code: 'book_on', value: '2026-07-16' }] } };
  const { api, sent } = answering([422, closed], [200, { booked: true }]);
  const store = new BookLeftOutStore(api);
  assert.equal(await store.send(bill, id, 2026), 'here');
  assert.equal(store.stopped()?.openDay, '2026-07-16');
  assert.equal(await store.send(bill, id, 2026), 'done');
  assert.deepEqual(sent.map(({ url }) => url.split('/left-out/')[1]), ['book', 'book?bookOn=2026-07-16']);
});
