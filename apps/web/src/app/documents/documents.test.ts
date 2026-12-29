import { askServer } from '../../../../../libs/api/src/refusals.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { oneDocument, type DocumentDetail, type DocumentRow } from './documents-api.ts';
import { documentView, waitingForLedger } from './document-view.ts';
import { notBookedAfterAll } from './paid-other-state.ts';
import { notVoided, voidLabel, voidMeans, VoidStore } from './void-state.ts';
import { DocumentsStore, type DocumentsList } from './documents-state.ts';
import { askedFor, documentLine, emptyList, paymentLines } from './documents-view.ts';

type Ready = Extract<DocumentsList, { kind: 'ready' }>;

const money = (amount: string, currency = 'NZD') => ({ amount, currency });
const books = { currency: 'NZD', today: '2026-08-10', timeZone: 'Pacific/Auckland' };
const row = (id: string, rest: Partial<DocumentRow> = {}): DocumentRow => ({
  id,
  number: id.toUpperCase(),
  party: 'Harbour Cafe',
  date: '2026-07-01',
  dueDate: '2026-07-20',
  sent: false,
  currency: 'NZD',
  decimals: 2,
  total: money('23000'),
  paid: money('0'),
  credited: money('0'),
  owing: money('23000'),
  notBooked: money('0'),
  ...rest,
});

const detail: DocumentDetail = {
  ...row('a', { paid: money('11500'), owing: money('11500') }),
  contact: { email: 'accounts@harbour.example', country: 'NZ', addressLines: ['1 Quay Street', 'Harbourtown'], taxNumber: '' },
  reference: null,
  note: null,
  net: money('20000'),
  tax: money('3000'),
  lines: [{ description: null, quantity: null, unitPrice: null, account: { code: '4000', name: 'Sales' }, taxCode: 'standard_sale', net: money('20000'), tax: money('3000'), gross: money('23000') }],
  linesKept: { descriptions: false, quantities: false },
  payments: [{ date: '2026-07-22', amount: money('11500'), from: 'bank', booked: 'booked', bankLine: { id: 'l', account: '1000', date: '2026-07-21' }, refusal: null }],
  credits: [],
  booking: { state: 'none', refusal: null },
  voided: null,
  history: [],
  actions: [],
};

test('a page says what the books did not take, and a payment dealt with says so with its note', () => {
  const view = (more: Partial<DocumentDetail>) => documentView({ ...detail, ...more }, 'sales', { ...books, timeZone: 'Pacific/Auckland' });
  assert.equal(view({ unheld: true, paid: money('0'), owing: money('0'), payments: [] }).owed, 'Nothing is counted as owed on it: the books did not take it.');
  const paidFor = view({ unheld: true, paid: money('5000'), owing: money('-5000'), payments: [] });
  assert.deepEqual([paidFor.owed, paidFor.left], ['The books did not take it, but 50.00 NZD is recorded as paid or credited against it.', null]);
  const gone = view({ voidRefused: true, voided: { at: '2026-07-21T00:00:00.000Z', reason: 'Wrong', booking: { state: 'refused', refusal: 'PERIOD_LOCKED' } } });
  assert.equal(gone.owed, 'Voided on 21 Jul, but the books did not take the reversal: they still hold 115.00 NZD of it.');
  const [payment] = view({ payments: [{ date: '2026-07-22', amount: money('11500'), from: 'bank', booked: 'dealt', note: 'Entered by hand', bankLine: null, refusal: null }] }).payments;
  assert.deepEqual([payment!.state, payment!.wrong], ['Not booked from this payment: marked as dealt with: Entered by hand', false]);
});

test('a payment left out is said with who left it out, when and why', () => {
  const left = { payment: 'p1', amount: money('5000'), date: '2026-07-03', by: 'Sam Example', at: '2026-07-05T01:00:00Z', note: 'paid twice' };
  assert.deepEqual(documentView({ ...detail, paymentsLeftOut: [left] }, 'sales', books).paymentsLeftOut.map(({ payment, amount, said }) => [payment, amount, said]), [['p1', '50.00', 'A payment of 50.00 on 3 Jul was left out by Sam Example on 5 Jul: paid twice.']]);
  assert.deepEqual(documentView(detail, 'sales', books).paymentsLeftOut, []);
});

test('a left out invoice says that nothing is owed on it, and who left it out', () => {
  const leftOutBy = { name: 'Sam Example', at: '2026-07-05T01:00:00Z', note: 'sold in error' };
  const shown = documentView({ ...detail, leftOut: true, leftOutBy, owing: money('0'), booking: { state: 'refused', refusal: 'NO_ACCOUNT' } }, 'sales', books);
  assert.deepEqual([shown.owed, shown.left, shown.refusal], ['Left out of the books: nothing is booked or owed on it.', null, '']);
  assert.equal(shown.leftOut, 'Left out on 5 Jul by Sam Example: sold in error');
});

test('a document with nothing owing says whether it was paid, credited or both', () => {
  const settled = (paid: string, credited: string) => {
    const each = { paid: money(paid), credited: money(credited), owing: money('0') };
    return [documentView({ ...detail, ...each }, 'sales', books).owed, documentLine(row('b', each), 'sales', books).over];
  };
  assert.deepEqual(settled('23000', '0'), ['Paid in full, 230.00 NZD.', '']);
  assert.deepEqual(settled('0', '23000'), ['Credited in full, 230.00 NZD.', 'Credited in full']);
  assert.deepEqual(settled('4000', '19000'), ['Nothing left to pay: 40.00 NZD paid, 190.00 NZD credited.', 'Paid and credited']);
});

test('the history of a credit that closed a document says what it did to the return, in the words of its side', () => {
  const said = (tax: string, box: boolean, kind: 'sales' | 'purchases') => {
    const credit = { id: 'c', number: 'C-1', date: '2026-07-10', reason: '', amount: money('100'), tax: money('0'), booked: 'booked' as const, closing: { tax: money(tax), box } };
    return documentView({ ...detail, credits: [credit] } as never, kind, { ...books, timeZone: 'Pacific/Auckland' }).credits[0]!.closing;
  };
  assert.equal(said('0', true, 'sales'), 'With it, an amount on your GST return changed. The GST stayed the same.');
  assert.equal(said('1', true, 'sales'), 'With it, GST of 0.01 more was counted on your GST return.');
  assert.equal(said('1', true, 'purchases'), 'With it, 0.01 more GST was claimed on your GST return.');
  assert.equal(said('-1', true, 'purchases'), 'With it, 0.01 less GST was claimed on your GST return.');
});

test('a total names its currency once', () => {
  const home = documentView(detail, 'sales', books);
  assert.deepEqual([home.totalName, home.total, home.namedTotal], ['Total NZD', '230.00', '230.00 NZD']);
  const foreign = documentView({ ...detail, currency: 'USD', total: money('23000', 'USD') }, 'sales', books);
  assert.deepEqual([foreign.totalName, foreign.total, foreign.namedTotal], ['Total', '230.00 USD', '230.00 USD']);
});

test('a document page says what is still owed, in the words of its side', () => {
  const shown = documentView(detail, 'sales', books);
  assert.equal(shown.title, 'Invoice A Harbour Cafe');
  assert.deepEqual([shown.owed, shown.due, shown.late], ['115.00 NZD still owed to you, of 230.00.', 'Due 20 Jul, 21 days overdue.', true]);
  assert.equal(shown.left?.label, 'Still owed to you');
  assert.deepEqual(shown.lines, [{ what: 'Sales', under: 'Account 4000, Sale with GST', net: '200.00', tax: '30.00', gross: '230.00' }]);
  assert.deepEqual(shown.payments[0]?.bankLine, { id: 'l', account: '1000', label: 'Bank line of 21 Jul' });
  assert.deepEqual(shown.about.map(({ label }) => label), ['Customer', 'Email', 'Address', 'Invoice date', 'Due']);
  const bill = documentView({ ...detail, owing: money('0') }, 'purchases', books);
  assert.deepEqual([bill.owed, bill.due, bill.left?.label], ['Paid in full, 230.00 NZD.', '', 'Still to pay']);
  const over = documentView({ ...detail, owing: money('-500') }, 'purchases', books);
  assert.deepEqual([over.owed, over.left], ['Overpaid by 5.00 NZD on this bill of 230.00.', { label: 'Overpaid by', amount: '5.00' }]);
  const credited = documentView({ ...detail, owing: money('-500'), credited: money('500') }, 'purchases', books);
  assert.deepEqual([credited.owed, credited.left?.label], ['Supplier owes you 5.00 NZD on this bill of 230.00.', 'Supplier owes you']);
  const theirs = documentView({ ...detail, owing: money('-500'), credited: money('500') }, 'sales', books);
  assert.deepEqual([theirs.owed, theirs.left?.label], ['You owe the customer 5.00 NZD on this invoice of 230.00.', 'You owe the customer']);
  const counted = { ...detail.lines[0]!, description: 'Catering', quantity: '2', unitPrice: money('10000') };
  const [line] = documentView({ ...detail, lines: [counted] }, 'sales', books).lines;
  assert.deepEqual([line?.what, line?.under], ['Catering', '4000 Sales, Sale with GST, 2 × 100.00']);
  assert.equal(documentView({ ...detail, booking: { state: 'refused', refusal: 'PERIOD_LOCKED through 2026-01-31' } }, 'sales', books).refusal, 'the period is closed, up to 31 Jan 2026.');
  assert.equal(documentView({ ...detail, booking: { state: 'refused', refusal: null } }, 'sales', books).refusal, `the ledger did not take it. ${askServer} Do not enter it again.`);
});

test('a refusal without words of its own gives its code, and a named one does not', () => {
  const why = (refusal: string) => documentView({ ...detail, booking: { state: 'refused', refusal } }, 'sales', books).refusal;
  assert.match(why('SOMETHING_NEW'), /Tell the person who runs the server this code: SOMETHING_NEW\. Do not enter it again\.$/);
  assert.doesNotMatch(why('UNBALANCED'), /this code/);
});

function server(answers: Record<string, unknown>) {
  const asked: string[] = [];
  const api = new Api(async (path) => {
    asked.push(path);
    return new Response(JSON.stringify(answers[path]), { status: path in answers ? 200 : 404 });
  });
  return { api, asked };
}

test('money still owed is overdue only after the due day has passed', () => {
  const due = (dueDate: string | null, owing = '23000') => {
    const { due, late } = documentLine(row('a', { dueDate, owing: money(owing) }), 'sales', books);
    return [due, late];
  };
  assert.deepEqual(due('2026-08-10'), ['Due 10 Aug', false]);
  assert.deepEqual(due('2026-08-09'), ['Due 9 Aug, 1 day overdue', true]);
  assert.deepEqual(due('2025-08-10'), ['Due 10 Aug 2025, 365 days overdue', true]);
  assert.deepEqual(due('2026-07-20', '0'), ['Due 20 Jul', false]);
  assert.deepEqual(due(null), ['No due date', false]);
  assert.deepEqual(due(null, '0'), ['No due date', false]);
});

test('the due column says the day, and the days overdue apart from it', () => {
  const column = (dueDate: string | null) => {
    const { dueDay, overdue } = documentLine(row('a', { dueDate }), 'sales', books);
    return [dueDay, overdue];
  };
  assert.deepEqual(column('2026-07-20'), ['20 Jul', '21 days overdue']);
  assert.deepEqual(column('2026-08-10'), ['10 Aug', '']);
  assert.deepEqual(column(null), ['No due date', '']);
});

test('a voided document says so in place of anything owed', () => {
  assert.equal(documentLine(row('a', { isVoid: true, owing: money('0') }), 'sales', books).over, 'Void');
});

test('another currency is named, unknown decimals are not guessed, and a payment not in the books is said', () => {
  const shown = documentLine(row('a', { owing: money('-500', 'AUD'), notBooked: money('11500') }), 'sales', books);
  assert.equal(shown.owing, '−5.00 AUD');
  assert.equal(shown.over, 'Overpaid');
  assert.equal(documentLine(row('a', { owing: money('-500'), credited: money('500') }), 'purchases', books).over, 'Supplier owes you');
  assert.equal(documentLine(row('a', { owing: money('-500'), credited: money('500') }), 'sales', books).over, 'You owe the customer');
  assert.equal(shown.notBooked, '115.00 of payments is not in the books.');
  assert.equal(documentLine(row('a', { decimals: null, number: '', party: '' }), 'purchases', books).total, 'Unreadable');
  const bare = documentLine(row('a', { number: '', party: '' }), 'purchases', books);
  assert.deepEqual([bare.name, bare.number], ['Bill with no number', 'No number']);
  const payments = [{ date: '2026-07-22', amount: money('11500'), from: 'bank' as const, booked: 'not_booked' as const }];
  assert.deepEqual(paymentLines({ ...row('a'), payments }, 'sales', books), [
    { day: '22 Jul', from: 'Bank line', state: 'Not in the books: the ledger did not take it', wrong: true, amount: '115.00' },
  ]);
  const other = [{ date: '2026-07-22', amount: money('-800'), from: 'other' as const, booked: 'booked' as const, id: 'p' }];
  const [refund] = paymentLines({ ...row('a'), payments: other }, 'sales', books);
  assert.deepEqual([refund!.from, refund!.takeBack, refund!.takenOn, refund!.back], ['Refund paid out', 'p', '2026-07-22', '8.00']);
  const [own] = paymentLines({ ...row('a'), payments: other }, 'purchases', books);
  assert.deepEqual([own!.from, own!.takeBack], ['Paid another way', 'p']);
});

test('empty pages with more behind them are read past, and more are added after', async () => {
  const { api, asked } = server({
    '/api/purchases/bills': { documents: [], next: 'p1' },
    '/api/purchases/bills?before=p1': { documents: [row('a')], next: 'p2' },
    '/api/purchases/bills?before=p2': { documents: [row('b')], next: null },
  });
  const store = new DocumentsStore(api, 'purchases');
  await store.load();
  await store.more();
  const now = store.list() as Ready;
  assert.deepEqual(now.documents.map(({ id }) => id), ['a', 'b']);
  assert.equal(now.next, null);
  assert.equal(asked.length, 3);
});

test('empty pages are read past only so far, and then left to be asked for', async () => {
  const empty = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`/api/sales/invoices?before=p${n}`, { documents: [], next: `p${n + 1}` }]));
  const { api, asked } = server({ '/api/sales/invoices': { documents: [], next: 'p1' }, ...empty });
  const store = new DocumentsStore(api, 'sales');
  await store.load();
  assert.equal(asked.length, 5);
  assert.equal((store.list() as Ready).next, 'p5');
});

test('a page that fails or does not read as documents is said, and more can be asked again', async () => {
  for (const wrong of [{ total: money('1.5') }, { owing: { amount: 1, currency: 'NZD' } }, { sent: 'no' }, { decimals: 7 }]) {
    const { api } = server({ '/api/sales/invoices': { documents: [{ ...row('a'), ...wrong }], next: null } });
    const store = new DocumentsStore(api, 'sales');
    await store.load();
    assert.equal(store.list().kind, 'failed');
  }
  const { api, asked } = server({ '/api/sales/invoices': { documents: [row('a')], next: 'gone' } });
  const store = new DocumentsStore(api, 'sales');
  await store.load();
  await store.more();
  const now = store.list() as Ready;
  assert.deepEqual([now.documents.length, now.next, now.more instanceof ApiError], [1, 'gone', true]);
  await store.more();
  assert.equal(asked.length, 3);
});

test('a document that does not read as one is refused', async () => {
  const payment = { date: '2026-07-22', amount: money('1'), from: 'bank', booked: 'booked', bankLine: null, refusal: null };
  const event = { at: '2026-07-20T00:00:00Z', what: 'booked', by: null, name: null, amount: null };
  const wrongs = [{ payments: [null] }, { payments: [{ ...payment, date: 1 }] }, { payments: [{ ...payment, amount: money('1.5') }] }, { payments: [{ ...payment, booked: 'refused' }] }, { lines: [{ account: null }] }, { net: money('x') }, { booking: null }, { contact: {} }, { history: undefined }, { history: [{ ...event, what: 'x' }] }, { history: [{ ...event, by: 1 }] }, { history: [{ ...event, name: 1 }] }, { history: [{ ...event, amount: money('1') }] }, { history: [{ ...event, what: 'paid', amount: money('x') }] }, { history: [{ ...event, at: 'soon' }] }, { history: [{ ...event, what: 'paid' }] }, { history: [{ ...event, what: 'credited', amount: money('1') }] }, { payments: [{ ...payment, bankLine: { id: 'l' } }] }];
  for (const wrong of wrongs) {
    const { api } = server({ '/api/sales/invoices/a': { ...detail, ...wrong } });
    await assert.rejects(oneDocument(api, 'sales', 'a'), ApiError);
  }
  assert.equal((await oneDocument(server({ '/api/sales/invoices/a': detail }).api, 'sales', 'a')).id, 'a');
  const dealt = { ...detail, payments: [{ ...payment, booked: 'dealt', note: 'Entered by hand' }] };
  assert.equal((await oneDocument(server({ '/api/sales/invoices/a': dealt }).api, 'sales', 'a')).payments[0]!.booked, 'dealt');
});

test('the chosen filter and search go with every read, older ones too', async () => {
  const { api, asked } = server({
    '/api/sales/invoices?show=paid&search=cafe+%26+co': { documents: [row('a')], next: 'p1' },
    '/api/sales/invoices?show=paid&search=cafe+%26+co&before=p1': { documents: [row('b')], next: null },
  });
  const store = new DocumentsStore(api, 'sales');
  await store.load({ show: 'paid', search: 'cafe & co' });
  await store.more();
  assert.equal((store.list() as Ready).documents.length, 2);
  await store.load();
  assert.equal(asked[2], asked[0]);
  await store.load({ show: 'all', search: '' });
  await store.load({ show: 'open', search: 'a' });
  assert.deepEqual(asked.slice(3), ['/api/sales/invoices?show=all', '/api/sales/invoices?search=a']);
});

test('what the address asks for is read with care', () => {
  assert.deepEqual(askedFor(undefined, undefined), { show: 'open', search: '' });
  assert.deepEqual(askedFor('paid', '  cafe '), { show: 'paid', search: 'cafe' });
  assert.deepEqual(askedFor('gone', ['a', 'b']), { show: 'open', search: 'a' });
  assert.equal(askedFor(['all', 'paid'], 'x'.repeat(150)).search.length, 100);
});

test('an empty list says what was looked for', () => {
  assert.equal(emptyList('sales', { show: 'open', search: '' }, false), 'No open invoices.');
  assert.equal(emptyList('purchases', { show: 'all', search: '' }, true), 'No bills found yet. Show more looks further back.');
  assert.equal(emptyList('sales', { show: 'paid', search: 'x' }, false), 'No settled invoice with that in its number or customer name.');
  assert.equal(emptyList('purchases', { show: 'all', search: 'x' }, true), 'No bill found yet with that in its number or supplier name.');
});

test('older rows that arrive after the list was read again are not added to it', async () => {
  let older = () => {};
  const page = (id: string, next: string | null) => new Response(JSON.stringify({ documents: [row(id)], next }));
  const api = new Api((path) => (path.includes('?') ? new Promise((answer) => (older = () => answer(page('b', null)))) : Promise.resolve(page('a', 'p1'))));
  const store = new DocumentsStore(api, 'sales');
  await store.load();
  const late = store.more();
  await store.load();
  older();
  await late;
  assert.deepEqual((store.list() as Ready).documents.map(({ id }) => id), ['a']);
});


test('a void bill says why, owes nothing and says whether its reversal is in the books', () => {
  const voided = { at: '2026-08-01T23:00:00.000Z', reason: 'Entered twice', booking: { state: 'refused' as const, refusal: null } };
  const shown = documentView({ ...detail, voided }, 'purchases', books);
  assert.deepEqual([shown.owed, shown.due, shown.late, shown.left], ['Void since 2 Aug: nothing is owed on it.', '', false, null]);
  assert.deepEqual(shown.voided, { reason: 'Entered twice', state: `The reversal is not in the books: the ledger did not take it. ${askServer}`, wrong: true });
  assert.ok(!shown.about.some(({ label }) => label === 'In the books'));
  const booked = documentView({ ...detail, voided: { ...voided, booking: { state: 'booked', refusal: null } } }, 'purchases', books);
  assert.deepEqual([booked.voided?.state, booked.voided?.wrong], ['The reversal is in the books.', false]);
  const reversal = (state: 'refused' | 'none', refusal: string | null) => documentView({ ...detail, voided: { ...voided, booking: { state, refusal } } }, 'purchases', books).voided?.state;
  assert.deepEqual([reversal('refused', 'ALREADY_REVERSED'), reversal('none', null)], ['The reversal is in the books.', 'Nothing was in the books to reverse.']);
  assert.match(reversal('refused', 'PERIOD_LOCKED through 2026-07-31')!, /Book the reversal to/);
  assert.equal(documentView({ ...detail, voided: { ...voided, booking: { state: 'pending', refusal: null } } }, 'purchases', books).voided?.state, 'The reversal is on its way to the ledger.');
});

test('voiding asks for a reason, and names the first open day only after the books ask for it', async () => {
  const sent: unknown[] = [];
  const locked = { error: { code: 'refused', message: 'locked', requestId: 'r', details: [{ code: 'period_locked', value: '2026-04-01' }] } };
  const api = new Api(async (path, init) => {
    sent.push([path, JSON.parse(String(init?.body))]);
    return new Response(JSON.stringify(sent.length === 1 ? locked : {}), { status: sent.length === 1 ? 400 : 200, headers: { 'content-type': 'application/json' } });
  });
  const store = new VoidStore(api);
  assert.equal(await store.send('purchases', 'a', 2026), 'here');
  assert.deepEqual([store.unsaid(), sent], [true, []]);
  store.reason.set(' Entered twice ');
  assert.equal(await store.send('purchases', 'a', 2026), 'here');
  assert.match(store.stopped()!.said, /booked on 1 Apr, the first open day/);
  assert.equal(await store.send('purchases', 'a', 2026), 'done');
  const path = '/api/purchases/bills/a/void';
  assert.deepEqual(sent, [[path, { reason: 'Entered twice' }], [path, { reason: 'Entered twice', bookOn: '2026-04-01' }]]);
});

test('a first open day the page already knows is named the first time', async () => {
  const sent: unknown[] = [];
  const api = new Api(async (_path, init) => {
    sent.push(JSON.parse(String(init?.body)));
    return new Response('{}', { headers: { 'content-type': 'application/json' } });
  });
  assert.equal(await new VoidStore(api).send('sales', 'i', 2026, 'Entered twice', '2026-04-01'), 'done');
  assert.deepEqual(sent, [{ reason: 'Entered twice', bookOn: '2026-04-01' }]);
});

test('each refusal to void says what to do', () => {
  const said = (code: string, status = 400) => notVoided(new ApiError(status, 'refused', 'r', code ? [{ code }] : []), 2026, 'purchases').said;
  assert.equal(said('bill_paid'), 'A payment is recorded on this bill: press Take back beside it first.');
  assert.equal(said('bill_credited'), 'A credit note is recorded on this bill: undo the credit note first.');
  assert.equal(said('not_booked'), 'The books have not answered for this bill yet: try again shortly.');
  assert.match(said('conflicted'), /operator has to settle/);
  assert.match(said('open_item'), /Remove it on Settings, Unpaid invoices and bills/);
  assert.match(notVoided(new ApiError(400, 'refused', 'r', [{ code: 'open_item' }]), 2026, 'sales').said, /If you loaded it with your opening balances, remove it on Settings, Unpaid invoices and bills/);
  assert.match(said('', 503), /only voided once/);
  assert.equal(said('', 403), 'You are not allowed to void bills.');
  assert.deepEqual(notVoided(new ApiError(400, 'refused', 'r', [{ code: 'book_on', value: '2026-05-01' }]), 2026, 'purchases').openDay, '2026-05-01');
  assert.equal(said('toString'), 'The bill was not voided. Reference: r');
});

test('voiding again sends the reason kept, once, and a bill that is gone is left to the page to say', async () => {
  const sent: unknown[] = [];
  let answer = (_: Response) => {};
  const api = new Api((_path, init) => {
    sent.push(JSON.parse(String(init?.body)));
    return new Promise((resolve) => (answer = resolve));
  });
  const store = new VoidStore(api);
  const first = store.send('purchases', 'a', 2026, 'Entered twice');
  assert.equal(await store.send('purchases', 'a', 2026, 'Entered twice'), 'here');
  answer(new Response(JSON.stringify({ error: { code: 'not_found', message: 'gone', requestId: 'r', details: [] } }), { status: 404, headers: { 'content-type': 'application/json' } }));
  assert.equal(await first, 'done');
  assert.deepEqual(sent, [{ reason: 'Entered twice' }]);
});

test('a void or actions the page cannot read is a bad answer', async () => {
  for (const bad of [{ voided: undefined }, { voided: { at: 'soon', reason: 'y', booking: { state: 'booked' } } }, { voided: { at: '2026-08-02T01:00:00.000Z', reason: 'y', booking: { state: 'lost' } } }, { actions: undefined }]) {
    const { api } = server({ '/api/purchases/bills/a': { ...detail, ...bad } });
    await assert.rejects(oneDocument(api, 'purchases', 'a'), { code: 'bad_answer' });
  }
});

test('the history says when, what and who, in the time zone of the books', () => {
  const event = { at: '2026-07-20T21:05:00.000Z', by: null, name: null, amount: null };
  const history = [
    { ...event, what: 'approved' as const, by: 'Robin Vale' },
    { ...event, what: 'paid' as const, amount: money('11500') },
    { ...event, what: 'file_added' as const },
    { ...event, what: 'credited' as const, name: 'CN-1', amount: money('2300') },
    { ...event, what: 'entered' as const },
    { ...event, what: 'received' as const },
    { ...event, what: 'booked' as const },
    { ...event, what: 'file_removed' as const, name: 'a.pdf' },
    { ...event, what: 'payment_undone' as const, amount: money('11500') },
    { ...event, what: 'supply_information' as const },
    { ...event, what: 'voided' as const },
  ];
  const shown = documentView({ ...detail, history }, 'sales', books).history;
  assert.deepEqual(shown.map(({ what, by }) => [what, by]), [['Approved', 'by Robin Vale'], ['Paid 115.00', ''], ['File added', ''], ['Credit note CN-1: 23.00', ''], ['Entered', ''], ['From another system', ''], ['Booked in the books', ''], ['File removed: a.pdf', ''], ['Payment of 115.00 taken back', ''], ['Tax invoice recorded', ''], ['Voided', '']]);
  assert.match(shown[0]!.when, /^21 Jul, 9:05/);
  const back = history.filter(({ what }) => what === 'paid' || what === 'payment_undone').map((each) => ({ ...each, amount: money('-11500') }));
  assert.deepEqual(documentView({ ...detail, history: back }, 'purchases', books).history.map(({ what }) => what), ['Set-off of 115.00', 'Set-off of 115.00 taken back']);
  assert.deepEqual(documentView({ ...detail, history: back }, 'sales', books).history.map(({ what }) => what), ['Refunded 115.00', 'Refund of 115.00 taken back']);
});

test('the void button says what the press will do', () => {
  assert.equal(voidLabel('purchases', ''), 'Void this bill');
  assert.equal(voidLabel('purchases', 'Entered twice'), 'Book the reversal');
  assert.equal(voidLabel('purchases', 'Entered twice', '1 Aug'), 'Void it, booked on 1 Aug');
});

test('each credit note says whether the books took it, and one that does not read is refused', async () => {
  const credit = { id: 'c', number: 'CN-1', date: '2026-07-20', reason: 'Returned', amount: money('2300'), tax: money('300'), booked: 'booked' as const };
  const credits = [credit, { ...credit, booked: 'pending' as const }, { ...credit, booked: 'not_booked' as const }];
  assert.deepEqual(
    documentView({ ...detail, credits }, 'sales', books).credits.map(({ state, wrong }) => [state, wrong]),
    [['', false], ['On its way to the ledger', false], [`The ledger did not take it as sent. ${askServer}`, true]],
  );
  const received = documentView({ ...detail, credits: [credit, { ...credit, received: '2026-08-03' }] }, 'purchases', books).credits;
  assert.deepEqual(received.map(({ undoOn }) => undoOn), ['2026-07-20', '2026-08-03']);
  const undoing = { ...credit, undoing: true as const };
  assert.deepEqual(
    documentView({ ...detail, credits: [...credits, undoing] }, 'sales', books).credits.map(({ undo }) => undo),
    ['c', undefined, undefined, undefined],
  );
  assert.equal(documentView({ ...detail, credits: [undoing] }, 'sales', books).credits[0]!.state, 'The reversal is on its way to the ledger.');
  assert.ok(waitingForLedger({ ...detail, booking: { state: 'booked', refusal: null }, payments: [], credits: [undoing] }));
  const undone = { at: '2026-07-21T02:00:00.000Z', what: 'credit_undone' as const, by: 'Sam', name: 'CN-1', amount: money('2300') };
  assert.equal(documentView({ ...detail, history: [undone] }, 'sales', books).history[0]!.what, 'Credit note CN-1 undone: 23.00');
  const written = { id: 'w', line: 1, amount: money('300'), decimals: 2, day: '2026-07-31', reason: 'Lost', booked: 'lost', undoable: true };
  const unread = { ...credit, writeOffs: { writable: [], written: [written] } };
  for (const bad of [{ ...credit, booked: 'lost' }, { ...credit, id: undefined }, { ...credit, amount: { amount: '1' } }, unread]) {
    await assert.rejects(oneDocument(server({ '/api/sales/invoices/a': { ...detail, credits: [bad] } }).api, 'sales', 'a'), ApiError);
  }
});

test('a booked day that is no day is a bad answer', async () => {
  for (const bookedOn of [20260901, '', 'soon']) {
    await assert.rejects(oneDocument(server({ '/api/sales/invoices/a': { ...detail, bookedOn } }).api, 'sales', 'a'), ApiError);
  }
});

test('a bill booked later than its date says on which day', () => {
  const booked = (more: object) => documentView({ ...detail, ...more }, 'purchases', books).about.find(({ label }) => label === 'Booked on')?.value;
  assert.equal(booked({}), undefined);
  assert.match(booked({ bookedOn: '2026-09-01' })!, /^1 Sep.*, the first open day$/);
  assert.match(documentView({ ...detail, bookedOn: '2026-09-01' }, 'purchases', books).bookedOn, /^1 Sep/);
  assert.equal(documentView(detail, 'purchases', books).bookedOn, '');
});

test('a bill says whether its tax invoice is held, and since when if that was recorded later', () => {
  const row = (more: object) => documentView({ ...detail, ...more }, 'purchases', books).taxInvoice;
  assert.equal(row({}), '');
  assert.equal(row({ actions: ['supply_information'] }), 'Not held');
  assert.equal(row({ taxInvoice: { heldOn: null } }), 'Held');
  assert.match(row({ taxInvoice: { heldOn: '2026-09-01' } }), /^Held, received 1 Sep/);
});

test('a day the tax invoice was held that is not a day is refused', async () => {
  for (const taxInvoice of [{ heldOn: 'soon' }, { heldOn: 20260901 }, {}]) {
    await assert.rejects(oneDocument(server({ '/api/sales/invoices/a': { ...detail, taxInvoice } }).api, 'sales', 'a'), ApiError);
  }
});

test('a payment that cannot be booked after all says why, and offers the first open day', () => {
  const said = (code: string, value = '') => notBookedAfterAll(new ApiError(400, 'refused', '', [{ code, value }]), 2026);
  assert.equal(said('overpaid').said, 'That is more than this invoice still owes, so it stays left out.');
  assert.equal(said('book_on', '2026-07-16').openDay, '2026-07-16');
  assert.equal(said('something_new').said, 'The payment was not booked.');
});

test('voiding a typed invoice speaks of the invoice and points to a credit note', async () => {
  const sent: string[] = [];
  const api = new Api(async (path) => {
    sent.push(path);
    return new Response('{}', { headers: { 'content-type': 'application/json' } });
  });
  assert.equal(await new VoidStore(api).send('sales', 'i', 2026, 'Entered twice'), 'done');
  assert.deepEqual(sent, ['/api/sales/invoices/i/void']);
  assert.equal(voidLabel('sales', ''), 'Void this invoice');
  assert.equal(
    voidMeans('sales', 'booked', '115.00 NZD', '1 Aug'),
    'Voiding takes this invoice off what you are owed and reverses it in the books: 115.00 NZD, dated 1 Aug, with its GST. It cannot be undone. If your customer already has this invoice, write a credit note instead.',
  );
  assert.equal(
    voidMeans('purchases', 'booked', '23.00 NZD', '25 Oct', '26 Oct'),
    'Voiding takes this bill off what you owe and reverses it in the books: 23.00 NZD, booked on 26 Oct, with its GST. It cannot be undone.',
  );
  assert.equal(voidMeans('sales', 'unbooked', '', ''), 'The ledger did not take this invoice, so there is nothing to reverse. Voiding takes it off what you are owed. It cannot be undone.');
  assert.equal(voidMeans('purchases', 'booked', '23.00 NZD', '2 Aug'), 'Voiding takes this bill off what you owe and reverses it in the books: 23.00 NZD, dated 2 Aug, with its GST. It cannot be undone.');
  const said = (code: string) => notVoided(new ApiError(400, 'refused', 'r', [{ code }]), 2026, 'sales').said;
  assert.equal(said('invoice_paid'), 'A payment is recorded on this invoice: press Take back beside it first.');
  assert.equal(said('invoice_credited'), 'A credit note is recorded on this invoice: undo the credit note first.');
});

test('a payment the ledger refused without a reason to name does not say so twice', () => {
  const said = (refusal: string) => {
    const payments = [{ date: '2026-07-22', amount: money('11500'), from: 'bank' as const, booked: 'not_booked' as const, refusal, bankLine: null }];
    return documentView({ ...detail, payments }, 'sales', books).payments[0]!.refusal;
  };
  assert.equal(said('INTERNAL'), 'Tell the person who runs the server this code: INTERNAL.');
  assert.equal(said('NO_LINES'), `Why: it has no lines. ${askServer}`);
  assert.equal(said(''), askServer);
});

test('a carried-in document says where it is removed, or what keeps it', () => {
  const said = (carriedIn: DocumentDetail['carriedIn'], sent = false) => {
    const view = documentView({ ...detail, carriedIn, sent }, 'sales', { ...books, timeZone: 'Pacific/Auckland' });
    return [view.about.find(({ label }) => label === 'Came from')?.value, view.removal];
  };
  assert.deepEqual(said({ kept: null }), ['Your opening balances. To remove it, go to Settings,', true]);
  assert.deepEqual(said({ kept: 'paid' }), ['Your opening balances. A payment is recorded on it, so it cannot be removed unless you undo that.', false]);
  assert.deepEqual(said({ kept: 'credited' }), ['Your opening balances. A credit note is on it, so it stays.', false]);
  assert.deepEqual(said(undefined), [undefined, false]);
  assert.deepEqual(said(undefined, true), ['Another system', false]);
});
