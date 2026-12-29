import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { bookingLines, closingWords, creditedLines, CreditNoteStore, creditStopped, creditWarnings } from './credit-note-state.ts';
import { planCredit } from './documents-api.ts';

const invoice = '1f0c0000-0000-4000-8000-000000000001';
const note = '1f0c0000-0000-4000-8000-000000000009';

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
const plan = { entries: [{ account: { code: '4000', name: 'Sales' }, side: 'debit', amount: money('10000') }], gross: money('11500'), tax: money('1500'), warnings: [] };
const wanted = { date: '2026-07-31', lines: [{ line: 2, gross: '11500' }] };

const filled = (api: Api) => {
  const store = new CreditNoteStore(api, 'sales', note);
  store.number.set(' CN-1 ');
  store.date.set('2026-07-31');
  store.reason.set('Returned');
  store.change(1, '115.00');
  return store;
};

test('only lines with an amount are credited, by their number on the invoice', () => {
  assert.deepEqual(creditedLines(['', '115', ' ', '0.50'], 2), [{ line: 2, gross: '11500' }, { line: 4, gross: '50' }]);
  assert.deepEqual(creditedLines(['', '-1'], 2), { problem: 'Line 2: write the amount as a figure above zero, or leave it empty.' });
  for (const bad of ['0.00', '0.505', 'abc']) assert.ok('problem' in creditedLines([bad], 2), bad);
  assert.deepEqual(creditedLines(['9,999,999,999,999.99'], 2), [{ line: 1, gross: '999999999999999' }]);
  assert.deepEqual(creditedLines(['10,000,000,000,000.00'], 2), { problem: 'Line 1: that amount is too large.' });
  assert.deepEqual(creditedLines([''], 2), { problem: 'Write the amount to credit on at least one line.' });
});

test('the booking names each account', () => {
  assert.deepEqual(bookingLines({ entries: [{ account: { code: '4000', name: 'Sales' }, side: 'debit', amount: money('10000') }] }), [
    { code: '4000', name: 'Sales', side: 'debit', amount: money('10000') },
  ]);
});

test('a credit note is booked only after what it books is shown and the question answered', async () => {
  const { api, sent } = answering([200, plan], [200, {}]);
  const store = filled(api);
  assert.equal(await store.book(invoice, 2), 'here');
  await store.check(invoice, 2);
  assert.equal(store.step(), 'asking');
  assert.equal(store.preview().kind, 'ready');
  assert.equal(await store.book(invoice, 2), 'done');
  assert.deepEqual(sent, [
    { url: `/api/sales/invoices/${invoice}/credits/plan`, body: wanted },
    { url: `/api/sales/invoices/${invoice}/credits`, body: { id: note, number: 'CN-1', reason: 'Returned', ...wanted } },
  ]);
});

test('a missing number or reason is said before anything is asked', async () => {
  const { api, sent } = answering();
  const store = filled(api);
  store.number.set('');
  await store.check(invoice, 2);
  assert.equal(store.stopped(), 'Give the credit note a number.');
  store.number.set('CN-1');
  store.reason.set(' ');
  await store.check(invoice, 2);
  assert.equal(store.stopped(), 'Say why the credit is given.');
  assert.deepEqual(sent, []);
});

test('a changed amount drops the preview and the question', async () => {
  const { api } = answering([200, plan]);
  const store = filled(api);
  await store.check(invoice, 2);
  store.change(1, '10');
  assert.equal(store.preview().kind, 'none');
  assert.equal(store.step(), 'writing');
});

test('a refusal is said in words, and the same note is sent again', async () => {
  const taken = { error: { code: 'conflict', details: [{ code: 'credit_number' }] } };
  const { api, sent } = answering([200, plan], [409, taken], [200, plan], [200, {}]);
  const store = filled(api);
  await store.check(invoice, 2);
  assert.equal(await store.book(invoice, 2), 'here');
  assert.equal(store.stopped(), 'A credit note has this number already. If it is this one, it is listed on the invoice. If not, use a different number.');
  store.number.set('CN-2');
  await store.check(invoice, 2);
  assert.equal(await store.book(invoice, 2), 'done');
  assert.equal((sent.at(-1)!.body as { id: string }).id, note);
});

test('a credit note dated in a locked period is booked on the first open day', async () => {
  const moved = { ...plan, moved: { bookedOn: '2026-08-01' } };
  const { api, sent } = answering([200, moved], [200, {}]);
  const store = filled(api);
  await store.check(invoice, 2);
  assert.equal(await store.book(invoice, 2), 'done');
  assert.equal(sent[1]!.url, `/api/sales/invoices/${invoice}/credits?bookOn=2026-08-01`);
  await assert.rejects(planCredit(answering([200, { ...plan, moved: {} }]).api, 'sales', invoice, wanted), ApiError);
});

test('when what is closed changed, the day is worked out again', async () => {
  for (const code of ['period_locked', 'book_on']) {
    const locked = { error: { code: 'refused', details: [{ code, value: '2026-08-01' }] } };
    const { api, sent } = answering([200, plan], [400, locked], [200, { ...plan, moved: { bookedOn: '2026-08-01' } }]);
    const store = filled(api);
    await store.check(invoice, 2);
    assert.equal(await store.book(invoice, 2), 'here');
    assert.equal(store.stopped(), 'What is closed has changed since this was worked out, so nothing was booked. Press the button again to see the day.');
    assert.equal(store.preview().kind, 'none');
    await store.check(invoice, 2);
    assert.equal(sent.length, 3);
    assert.equal(store.step(), 'asking');
  }
});

test('the most that can be credited is said as money', () => {
  const most = (value: string, row?: number) => creditStopped('sales', new ApiError(400, 'refused', '', [{ code: 'credit_amount', value, ...(row && { row }) }]), 2, '', 'fallback');
  assert.equal(most('11500', 2), 'Line 2 takes a credit of at most 115.00.');
  assert.equal(most('0', 2), 'Nothing can be credited on line 2.');
  assert.equal(most('500'), 'At most 5.00 can be credited on this invoice now.');
  assert.equal(most('lots'), 'fallback');
  const off = (value: string) => creditStopped('purchases', new ApiError(400, 'refused', '', [{ code: 'credit_discount', row: 1, value }, { code: 'discount', value: '11500' }]), 2, '', 'fallback');
  assert.equal(off('103500'), 'The bill has a discount of 115.00: credit at most 1,035.00 on line 1.');
  assert.equal(off('0'), 'The bill has a discount of 115.00: nothing more can be credited on line 1.');
});

test('an unanswered send may be sent again, and another failure names its reference', () => {
  assert.equal(creditStopped('sales', new ApiError(0, 'unreachable', ''), 2, 'unsure', 'done'), 'unsure');
  assert.equal(creditStopped('sales', new ApiError(400, 'refused', 'r-1'), 2, 'unsure', 'done'), 'done Reference: r-1');
});

test('after a lost answer the same note is sent again', async () => {
  const sent: { id?: string }[] = [];
  let lost = true;
  const api = new Api(async (url, init) => {
    const body = JSON.parse(String(init?.body));
    if (url.endsWith('/plan')) return new Response(JSON.stringify(plan), { headers: { 'content-type': 'application/json' } });
    sent.push(body);
    if (lost) throw new TypeError('offline');
    return new Response('{}', { headers: { 'content-type': 'application/json' } });
  });
  const store = filled(api);
  await store.check(invoice, 2);
  assert.equal(await store.book(invoice, 2), 'here');
  assert.equal(store.stopped(), 'It may not have been booked. Press the button again without leaving this page: it is only booked once. If you do leave, look on the invoice before entering it again.');
  lost = false;
  await store.check(invoice, 2);
  assert.equal(await store.book(invoice, 2), 'done');
  assert.deepEqual(sent.map(({ id }) => id), [note, note]);
});

test('a preview that answers after the amount changed is not shown', async () => {
  let answer = (_: Response) => {};
  const store = filled(new Api(() => new Promise<Response>((resolve) => (answer = resolve))));
  const looking = store.look(invoice, 2);
  store.change(1, '10');
  answer(new Response(JSON.stringify(plan), { headers: { 'content-type': 'application/json' } }));
  await looking;
  assert.equal(store.preview().kind, 'none');
});

test('each refusal has words of its own', () => {
  for (const code of ['credit_date', 'credit_number', 'credit_exists', 'credit_lines', 'not-built', 'no_role']) {
    assert.notEqual(creditStopped('sales', new ApiError(400, 'refused', '', [{ code }]), 2, '', 'fallback'), 'fallback', code);
  }
});

test('a preview that does not read is refused', async () => {
  const [first] = plan.entries;
  const wanted = { date: '2026-07-20', lines: [{ line: 1, gross: '2300' }] };
  for (const bad of [{ ...plan, entries: [{ ...first, side: 'both' }] }, { ...plan, gross: {} }, { ...plan, tax: undefined }, { ...plan, warnings: undefined }, { ...plan, warnings: [{ code: 'likely_credit', value: 6, message: '' }] }]) {
    await assert.rejects(planCredit(answering([200, bad]).api, 'sales', invoice, wanted), ApiError);
  }
});

test('a credit note like an earlier one is named, and any other warning is said as sent', () => {
  const warnings = [{ code: 'likely_credit', value: 'CN-6', message: 'as sent' }, { code: 'other', value: '', message: 'as sent' }];
  assert.deepEqual(creditWarnings('sales', { warnings }), ['Credit note CN-6 of this invoice has the same lines and amounts. Check that you are not entering it twice.', 'as sent']);
});

const bill = (owing: string) => ({
  id: invoice, number: 'B-1', party: 'Harbour Cafe', date: '2026-07-01', dueDate: '2026-07-20', sent: false, currency: 'NZD', decimals: 2,
  total: money('23000'), paid: money('0'), credited: money('0'), owing: money(owing), notBooked: money('0'), contact: null, reference: null, note: null,
  net: money('20000'), tax: money('3000'), lines: [], linesKept: { descriptions: false, quantities: false }, payments: [], credits: [],
  booking: { state: 'none', refusal: null }, voided: null, history: [], actions: ['credit'],
});

test('a supplier\u2019s credit note goes to the bill and says what the supplier will then owe, from the bill as it is now', async () => {
  const planned = [200, plan] as [number, unknown];
  for (const [owing, owed] of [['23000', ''], ['11500', ''], ['500', '11000'], ['-500', '12000']] as const) {
    const { api, sent } = answering(planned, [200, bill(owing)], [200, {}]);
    const store = new CreditNoteStore(api, 'purchases', note);
    store.number.set('S-1');
    store.date.set('2026-07-31');
    store.reason.set('Returned');
    store.change(0, '115.00');
    await store.check(invoice, 2);
    const preview = store.preview();
    assert.equal(preview.kind === 'ready' && preview.owed, owed, owing);
    assert.equal(await store.book(invoice, 2), 'done');
    assert.deepEqual(sent.map(({ url }) => url), [`/api/purchases/bills/${invoice}/credits/plan`, `/api/purchases/bills/${invoice}`, `/api/purchases/bills/${invoice}/credits`]);
  }
});

test('a bill\u2019s refusals are said in the words of a bill', () => {
  const said = (code: string, row?: number) => creditStopped('purchases', new ApiError(400, 'refused', '', [{ code, ...(row && { row }) }]), 2, '', 'fallback');
  for (const code of ['credit_date', 'credit_exists', 'credit_lines', 'not-built', 'no_role']) assert.doesNotMatch(said(code), /fallback|invoice/, code);
  assert.match(said('credit_number'), /on this bill or another/);
  assert.equal(creditStopped('purchases', new ApiError(400, 'refused', '', [{ code: 'credit_opening', row: 1, value: '9200' }]), 2, '', 'fallback'),
    'Line 1 takes a credit of at most 92.00. The rest was paid before your books started here. Code its refund from the bank line.');
  assert.match(said('not-built', 2), /^Line 2: its GST is written off\. On the bill, .*write off what is left\.$/);
  assert.match(said('entry_refused'), /do not hold this bill/);
  assert.match(said('not_booked'), /payment of this bill yet\. Try again/);
  assert.match(said('not_booked', 2), /^Line 2: .*Try again shortly/);
  assert.match(creditWarnings('purchases', { warnings: [{ code: 'likely_credit', value: 'S-1', message: '' }] })[0]!, /of this bill/);
});

test('a preview already shown for these amounts is not asked for again', async () => {
  const { api, sent } = answering([200, plan], [200, plan]);
  const store = filled(api);
  await store.look(invoice, 2);
  await store.look(invoice, 2);
  assert.equal(store.preview().kind, 'ready');
  assert.equal(sent.length, 1);
  store.date.set('2026-01-02');
  await store.look(invoice, 2);
  assert.equal(sent.length, 2);
});

test('the day a supplier’s credit note came in is planned and booked with, only when it differs from its date', async () => {
  for (const [received, sent] of [['2026-08-03', '2026-08-03'], ['2026-07-31', undefined]] as const) {
    const { api, sent: asked } = answering([200, plan], [200, bill('23000')], [200, {}]);
    const store = new CreditNoteStore(api, 'purchases', note);
    store.number.set('S-1');
    store.date.set('2026-07-31');
    store.received.set(received);
    store.reason.set('Returned');
    store.change(0, '115.00');
    await store.check(invoice, 2);
    assert.equal(await store.book(invoice, 2), 'done');
    for (const each of [asked[0]!, asked[2]!]) assert.equal((each.body as { received?: string }).received, sent, `${each.url} ${received}`);
  }
});

test('a sales credit note sends no day received', async () => {
  const { api, sent } = answering([200, plan]);
  const store = filled(api);
  store.received.set('2026-08-03');
  await store.look(invoice, 2);
  assert.equal((sent[0]!.body as { received?: string }).received, undefined);
});

test('the preview says whether closing the document changes the return or only moves rounding', () => {
  const said = (tax: string, box: boolean, period: { periodEnd?: string; filed?: boolean } = {}, kind: 'sales' | 'purchases' = 'sales') =>
    closingWords({ ...plan, closing: { tax: money(tax), box, ...period } } as never, kind, 'NZD', 2, (date) => date);
  assert.equal(closingWords(plan as never, 'sales', 'NZD', 2, (date) => date), '');
  assert.equal(said('-1', false), '0.01 of GST moves to the GST account as rounding. Your return does not change.');
  assert.equal(said('1', true, { periodEnd: '2026-07-31', filed: false }), 'Booking this also counts GST of 0.01 more, in the period to 2026-07-31.');
  assert.equal(said('-13', true), 'Booking this also counts GST of 0.13 less.');
  assert.equal(said('0', true), 'Booking this also changes an amount on your GST return. The GST stays the same.');
  assert.equal(said('0', true, { periodEnd: '2026-07-31' }),
    'Booking this also changes an amount on your GST return, in the period to 2026-07-31. The GST stays the same.');
  assert.equal(said('0', true, { periodEnd: '2026-07-31', filed: true }),
    'Booking this also changes an amount on your GST return. The GST stays the same. The return to 2026-07-31 is recorded, so the change goes in a later return as a late item.');
  assert.equal(said('1', true, {}, 'purchases'), 'Booking this also claims 0.01 more GST.');
  assert.equal(said('-1', true, { periodEnd: '2026-07-31' }, 'purchases'), 'Booking this also claims 0.01 less GST, in the period to 2026-07-31.');
  assert.equal(said('1', true, { periodEnd: '2026-07-31', filed: true }, 'purchases'),
    'Booking this also claims 0.01 more GST. The return to 2026-07-31 is recorded, so it goes in a later return as a late item.');
  assert.equal(closingWords({ ...plan, tax: { amount: '1500', currency: 'USD' }, closing: { tax: money('1'), box: false } } as never, 'sales', 'NZD', 2, (date) => date),
    '0.01 NZD of GST moves to the GST account as rounding. Your return does not change.');
  assert.equal(said('1', true, { periodEnd: '2026-07-31', filed: true }),
    'Booking this also counts GST of 0.01 more. The return to 2026-07-31 is recorded, so it goes in a later return as a late item.');
});
