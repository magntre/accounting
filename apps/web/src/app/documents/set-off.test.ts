import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { paymentLines } from './documents-view.ts';
import { billsToPay, creditSide, most, offeredSide, setOffCredit, setOffOffered, setOffSentence, SetOffStore, type Credit } from './set-off-state.ts';

const credited = '1f0c0000-0000-4000-8000-000000000002';
const open = '1f0c0000-0000-4000-8000-000000000003';
const id = '1f0c0000-0000-4000-8000-000000000009';
const nzd = (amount: string) => ({ amount, currency: 'NZD' });
const credit: Credit = { id: credited, party: 'Kauri Supplies', number: 'SH-2041', currency: 'NZD', home: 'NZD', owed: '23000', decimals: 2 };
const row = { id: open, number: 'B-7', party: 'kauri  supplies', date: '2026-07-01', dueDate: null, sent: false, currency: 'NZD', decimals: 2, total: nzd('57500'), paid: nzd('0'), credited: nzd('0'), owing: nzd('57500'), notBooked: nzd('0') };

test('the credit is offered to an owner on a bill that owes money back', () => {
  const bill = { id: credited, number: 'SH-2041', party: 'Kauri Supplies', voided: null, booking: { state: 'booked' as const, refusal: null }, owing: nzd('-23000'), currency: 'NZD', decimals: 2 };
  const owner = { currency: 'NZD', decimals: 2, permissions: ['purchases.bills.pay' as const] };
  assert.deepEqual(setOffCredit(bill, owner), credit);
  assert.equal(setOffCredit(bill, { ...owner, permissions: [] }), undefined);
  assert.equal(setOffCredit({ ...bill, owing: nzd('100') }, owner), undefined);
  assert.equal(setOffCredit({ ...bill, decimals: null }, owner), undefined);
  const abroad = setOffCredit({ ...bill, currency: 'USD', owing: { amount: '-23000', currency: 'USD' } }, owner)!;
  assert.deepEqual(abroad, { ...credit, currency: 'USD' });
  assert.equal(creditSide(abroad).intro, '230.00 USD is owed to you here. It pays the other bill, and no money account is touched. A difference between the two exchange rates is booked as a gain or loss in NZD.');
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
  const store = new SetOffStore(api, () => creditSide(credit), id);
  await store.load();
  assert.equal(store.more, true);
  const accounts = store.accounts();
  assert.deepEqual(accounts.kind === 'open' && accounts.accounts, [{ code: open, label: 'B-7: 575.00 to pay' }]);
  assert.equal(await store.send(credited, 2, 2026), 'here');
  assert.equal(store.stopped()?.said, 'Pick a bill to use.');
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
  assert.equal(setOffSentence(plan, credit, 'SH-2041', 'bill SH-2050'), '115.00 of the credit on SH-2041 pays bill SH-2050.');
  assert.equal(creditSide({ ...credit, number: '' }).sentence(plan, undefined), '115.00 of the credit on this bill pays the other bill.');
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
  for (const [code, said] of [['other_supplier', /from another supplier/], ['no_role', /Settings, Chart of accounts/]] as const) {
    const api = new Api(async () => new Response(JSON.stringify({ error: { code: 'refused', details: [{ code }] } }), { status: 422, headers: { 'content-type': 'application/json' } }));
    const store = new SetOffStore(api, () => creditSide(credit), id);
    store.account.set(open);
    store.date.set('2026-07-15');
    store.amount.set('230');
    await store.send(credited, 2, 2026);
    assert.match(store.stopped()?.said ?? '', said);
  }
});

test('the open bill offers the credit, picks the only one and sends it to itself', async () => {
  const bill = { id: open, number: 'B-7', owing: nzd('11500'), currency: 'NZD', decimals: 2 };
  const home = { currency: 'NZD', decimals: 2 };
  const setOffs = [{ bill: credited, number: 'SH-2041', date: '2026-07-02', owed: nzd('23000') }];
  assert.equal(setOffOffered(bill, home), undefined);
  const abroad = offeredSide(setOffOffered({ ...bill, setOffs, currency: 'USD' }, home)!);
  assert.equal(abroad.offer, 'The supplier owes you 230.00 USD on another bill.');
  assert.deepEqual([abroad.currency, abroad.home], ['USD', 'NZD']);
  const inDollars = { date: '2026-07-15', entry: [{ code: '800', name: 'Payables', side: 'debit' as const, amount: { amount: '11500', currency: 'USD' } }], tax: [] };
  assert.equal(abroad.sentence(inDollars, { id: credited, number: 'SH-2041', name: 'bill SH-2041', label: '', most: '' }), '115.00 USD of the credit on SH-2041 pays bill B-7.');
  const side = offeredSide(setOffOffered({ ...bill, setOffs }, home)!);
  assert.equal(side.offer, 'The supplier owes you 230.00 on another bill.');
  const sent: { url: string; body: unknown }[] = [];
  const plan = { date: '2026-07-15', entry: [{ code: '800', name: 'Payables', side: 'debit' as const, amount: nzd('11500') }], tax: [] };
  const api = new Api(async (url, init) => {
    sent.push({ url, body: init?.body && JSON.parse(String(init.body)) });
    return new Response(JSON.stringify(plan), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  const store = new SetOffStore(api, () => side, id);
  await store.load();
  assert.equal(store.account(), credited);
  assert.equal(store.amount(), '115.00');
  assert.equal(store.sentence(plan), '115.00 of the credit on SH-2041 pays bill B-7.');
  store.date.set('2026-07-15');
  await store.look(open, 2, 2026);
  assert.deepEqual(sent, [{ url: `/api/purchases/bills/${open}/set-offs?dryRun=true`, body: { id, date: '2026-07-15', amount: '11500', from: credited } }]);
});

test('with two credits none is picked, and the offer names what is owed on them together', async () => {
  const year = new Date().getFullYear();
  const unnumbered = { number: '', date: `${year}-07-02`, owed: nzd('500') };
  const offers = [{ bill: credited, number: 'SH-2041', date: `${year}-07-02`, owed: nzd('23000') }, { bill: id, ...unnumbered }, { bill: '1f0c0000-0000-4000-8000-000000000004', ...unnumbered }];
  const side = offeredSide({ id: open, number: 'B-7', currency: 'NZD', home: 'NZD', decimals: 2, owing: '57500', offers });
  assert.equal(side.offer, 'The supplier owes you 240.00 on other bills.');
  const store = new SetOffStore(new Api(async () => new Response()), () => side, id);
  await store.load();
  assert.equal(store.account(), '');
  const accounts = store.accounts();
  assert.deepEqual(accounts.kind === 'open' && accounts.accounts.map(({ label }) => label), ['SH-2041: 230.00 owed to you', 'Bill of 2 Jul with no number: 5.00 owed to you', 'Bill of 2 Jul with no number: 5.00 owed to you (2)']);
  const plan = { date: `${year}-07-15`, entry: [{ code: '800', name: 'Payables', side: 'debit' as const, amount: nzd('500') }], tax: [] };
  store.pick('1f0c0000-0000-4000-8000-000000000004');
  assert.equal(store.sentence(plan), '5.00 of the credit on bill of 2 Jul with no number (2) pays bill B-7.');
});

test('two bills to pay that have no number and read alike are told apart', async () => {
  const bare = { ...row, number: '', date: `${new Date().getFullYear()}-07-01` };
  const page = { documents: [bare, { ...bare, id }], next: null };
  const { others } = await creditSide(credit).list(new Api(async () => new Response(JSON.stringify(page), { headers: { 'content-type': 'application/json' } })));
  assert.deepEqual(others.map(({ label }) => label), ['Bill of 1 Jul with no number: 575.00 to pay', 'Bill of 1 Jul with no number: 575.00 to pay (2)']);
});

test('a use of money held is named under Payments and taken back as one', () => {
  const payment = { date: '2026-07-15', from: 'other' as const, id, booked: 'booked' as const, held: true as const, amount: nzd('23000') };
  const [line] = paymentLines({ decimals: 2, payments: [payment] }, 'sales', { currency: 'NZD', today: '2026-07-20' });
  assert.deepEqual([line!.from, line!.takeBack, line!.held, line!.back], ['Paid from money held', id, true, '230.00']);
});
