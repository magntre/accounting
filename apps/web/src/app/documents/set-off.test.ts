import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { paymentLines } from './documents-view.ts';
import { billsToPay, most, setOffCredit, setOffSentence, SetOffStore, type Credit } from './set-off-state.ts';

const credited = '1f0c0000-0000-4000-8000-000000000002';
const open = '1f0c0000-0000-4000-8000-000000000003';
const id = '1f0c0000-0000-4000-8000-000000000009';
const nzd = (amount: string) => ({ amount, currency: 'NZD' });
const credit: Credit = { id: credited, party: 'Kauri Supplies', number: 'SH-2041', currency: 'NZD', owed: '23000', decimals: 2 };
const row = { id: open, number: 'B-7', party: 'kauri  supplies', date: '2026-07-01', dueDate: null, sent: false, currency: 'NZD', decimals: 2, total: nzd('57500'), paid: nzd('0'), credited: nzd('0'), owing: nzd('57500'), notBooked: nzd('0') };

test('the credit is offered to an owner on a bill that owes money back in the books’ currency', () => {
  const bill = { id: credited, number: 'SH-2041', party: 'Kauri Supplies', voided: null, booking: { state: 'booked' as const, refusal: null }, owing: nzd('-23000'), currency: 'NZD' };
  const owner = { currency: 'NZD', decimals: 2, permissions: ['purchases.bills.pay' as const] };
  assert.deepEqual(setOffCredit(bill, owner), credit);
  assert.equal(setOffCredit(bill, { ...owner, permissions: [] }), undefined);
  assert.equal(setOffCredit({ ...bill, owing: nzd('100') }, owner), undefined);
  assert.equal(setOffCredit({ ...bill, currency: 'USD' }, owner), undefined);
  assert.equal(setOffCredit({ ...bill, voided: { at: '2026-07-02T00:00:00.000Z', by: 'Robin Vale', reversal: 'booked' } as never }, owner), undefined);
  assert.equal(setOffCredit({ ...bill, booking: { state: 'refused', refusal: 'PERIOD_LOCKED' } }, owner), undefined);
});

test('only other bills of the same supplier with something to pay are listed, and the smaller amount is used', () => {
  const rows = [row, { ...row, id: credited }, { ...row, party: 'Kauri Supplies Ltd' }, { ...row, currency: 'USD' }, { ...row, owing: nzd('0') }];
  assert.deepEqual(billsToPay(rows, credit), [row]);
  assert.equal(most('23000', '57500'), '23000');
  assert.equal(most('23000', '500'), '500');
});

test('a bill is picked, the booking is shown, and the set-off is sent to the bill being paid', async () => {
  const sent: { url: string; body: unknown }[] = [];
  const answers: unknown[] = [{ documents: [row], next: 'more' }, { date: '2026-07-15', entry: [], tax: [] }, { id }];
  const api = new Api(async (url, init) => {
    sent.push({ url, body: init?.body && JSON.parse(String(init.body)) });
    return new Response(JSON.stringify(answers.shift()), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  const store = new SetOffStore(api, () => credit, id);
  await store.load();
  assert.equal(store.more, true);
  const accounts = store.accounts();
  assert.deepEqual(accounts.kind === 'open' && accounts.accounts, [{ code: open, label: 'B-7: 575.00 to pay' }]);
  assert.equal(await store.send(credited, 2, 2026), 'here');
  assert.equal(store.stopped()?.said, 'Pick the bill to use it on.');
  store.pick(open);
  await store.send(credited, 2, 2026);
  assert.equal(store.stopped()?.said, 'Say the day of the set-off.');
  store.date.set('2026-07-15');
  store.amount.set('0');
  await store.send(credited, 2, 2026);
  assert.equal(store.stopped()?.said, 'Write the amount, above zero.');
  store.pick(open);
  assert.equal(store.amount(), '230.00');
  await store.look(credited, 2, 2026);
  assert.equal(store.preview().kind, 'ready');
  assert.equal(await store.send(credited, 2, 2026), 'done');
  const body = { id, date: '2026-07-15', amount: '23000', from: credited };
  assert.deepEqual(sent.slice(1), [
    { url: `/api/purchases/bills/${open}/set-offs?dryRun=true`, body },
    { url: `/api/purchases/bills/${open}/set-offs`, body },
  ]);
});

test('the preview says which credit pays which bill', () => {
  const plan = { date: '2026-07-15', entry: [{ code: '800', name: 'Payables', side: 'debit' as const, amount: nzd('11500') }], tax: [] };
  assert.equal(setOffSentence(plan, credit, 'SH-2050'), '115.00 of the credit on SH-2041 pays bill SH-2050.');
  assert.equal(setOffSentence(plan, { ...credit, number: '' }, ''), '115.00 of the credit on this bill pays the other bill.');
});

test('a set-off is named under Payments on both bills, with the other bill to open', () => {
  const payment = { date: '2026-07-15', from: 'other' as const, id, booked: 'booked' as const, setOff: { bill: open, number: 'B-7' } };
  const lines = paymentLines({ decimals: 2, payments: [{ ...payment, amount: nzd('-23000') }, { ...payment, amount: nzd('23000') }] }, 'purchases', { currency: 'NZD', today: '2026-07-20' });
  assert.deepEqual(lines.map(({ from, other, back }) => [from, other, back]), [
    ['Credit used on', { bill: open, label: 'bill B-7' }, '230.00'],
    ['Set off with the credit on', { bill: open, label: 'bill B-7' }, '230.00'],
  ]);
});

test('a refused set-off says what to do', async () => {
  for (const [code, said] of [['other_supplier', /from another supplier/], ['no_role', /missing an account/]] as const) {
    const api = new Api(async () => new Response(JSON.stringify({ error: { code: 'refused', details: [{ code }] } }), { status: 422, headers: { 'content-type': 'application/json' } }));
    const store = new SetOffStore(api, () => credit, id);
    store.account.set(open);
    store.date.set('2026-07-15');
    store.amount.set('230');
    await store.send(credited, 2, 2026);
    assert.match(store.stopped()?.said ?? '', said);
  }
});
