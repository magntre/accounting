import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { byReason, HeldInvoicesStore, type HeldList } from './held-state.ts';
import { asideWords, batchDayWords, bookAllWords, dismissedWords, heldWords, lateDayWords, lateEntryWords, leavesOutWords, leftAgainWords, leftBeforeWords, reasonWords, startingNote } from './held-texts.ts';

const none = { startDay: null, leftOut: { count: 0, invoices: [] } };

type Ready = Extract<HeldList, { kind: 'ready' }>;

const invoice = (invoiceId: string) => ({ invoiceId, content: 'f'.repeat(64), number: invoiceId.toUpperCase(), customer: 'Example Ltd', date: '2026-07-01', total: { amount: '11500', currency: 'NZD' }, decimals: 2, reason: 'LINES_TOTAL', alike: [] as string[], leftBefore: [] as string[], leavesOut: 0, dismissable: true, booked: false, leavable: false, gateways: [] as { gateway: string; currency: string }[] });
const listed: [number, unknown] = [200, { invoices: [invoice('a'), invoice('b')], next: null, openDay: null, ...none }];
const refusal = (code: string): [number, unknown] => [409, { error: { code: 'conflict', requestId: 'r', details: [{ code }] } }];

async function opened(answer: [number, unknown], read = listed) {
  const sent: unknown[] = [];
  let reads = 0;
  const api = new Api(async (_path, init) => {
    if (init.body) sent.push(JSON.parse(String(init.body)));
    else reads += 1;
    const [status, body] = init.body ? answer : read;
    return new Response(JSON.stringify(body), { status });
  });
  const store = new HeldInvoicesStore(api);
  await store.load();
  store.choose(invoice('a'));
  const ids = () => (store.list() as Ready).invoices.map((each) => each.invoiceId);
  const words = () => (store.step() as { words: string }).words;
  return { store, sent, reads: () => reads, ids, words };
}

test('pressed twice it is sent once, for the content that was read', async () => {
  const { store, sent, ids, words } = await opened([200, { outcome: 'released', reason: null }]);
  await Promise.all([store.decide('release', ' totals put right '), store.decide('release', 'totals put right')]);
  assert.deepEqual(sent, [{ invoice: 'a', content: 'f'.repeat(64), note: 'totals put right' }]);
  assert.deepEqual(ids(), ['b']);
  assert.equal(words(), 'Invoice A is booked.');
});

test('nothing is sent without a note', async () => {
  const { store, sent, words } = await opened([200, { dismissed: true }]);
  for (const note of ['   ', 'n'.repeat(501)]) {
    await store.decide('dismiss', note);
    assert.match(words(), /note/i);
  }
  assert.deepEqual(sent, []);
  await store.decide('dismiss', 'n'.repeat(500));
  assert.equal(sent.length, 1);
});

test('an invoice that is still held stays and says why', async () => {
  const { store, ids, words } = await opened([200, { outcome: 'held', reason: 'NO_RATE' }]);
  await store.decide('release', 'again');
  assert.deepEqual(ids(), ['a', 'b']);
  assert.equal((store.list() as Ready).invoices[0]!.reason, 'NO_RATE');
  assert.equal(store.chosen()!.reason, 'NO_RATE');
  assert.equal(words(), `Still held. ${reasonWords('NO_RATE')}`);
  assert.match(words(), /Add the rate in Settings, Exchange rates\.$/);
});

test('a dismissed invoice, or one decided elsewhere, leaves the list', async () => {
  for (const answer of [[200, { dismissed: true }], refusal('not_held')] as [number, unknown][]) {
    const { store, ids } = await opened(answer);
    await store.decide('dismiss', 'sent twice');
    assert.deepEqual(ids(), ['b']);
    assert.equal(store.chosen(), null);
  }
});

test('a left out invoice leaves the list and says nothing is owed on it', async () => {
  const { store, sent, ids, words } = await opened([200, { leftOut: true }]);
  await store.decide('leaveOut', 'sold in error');
  assert.deepEqual(sent, [{ invoice: 'a', content: 'f'.repeat(64), note: 'sold in error' }]);
  assert.deepEqual(ids(), ['b']);
  assert.equal(words(), 'Invoice A is left out of the books. It is not booked and nothing is owed on it.');
});

test('dismissing says whether the invoice was ever booked', async () => {
  for (const [booked, said] of [
    [false, 'Invoice A is dismissed. It is not booked.'],
    [true, 'The change to A is dismissed. The invoice stays in the books as it was.'],
  ] as const) {
    const { store, words } = await opened([200, { dismissed: true }]);
    store.choose({ ...invoice('a'), booked });
    await store.decide('dismiss', 'checked');
    assert.equal(words(), said);
  }
});

test('a dismissed invoice with no number is still named', () => {
  assert.equal(dismissedWords({ number: '', booked: false }), 'The invoice is dismissed. It is not booked.');
  assert.equal(dismissedWords({ number: '', booked: true }), 'The change to the invoice is dismissed. The invoice stays in the books as it was.');
});

test('a closed period names the payment where the invoice is already booked', () => {
  const late = { ...invoice('a'), reason: 'PERIOD_CLOSED' };
  const paid = { ...late, booked: true };
  assert.equal(heldWords(late), 'It is dated in a closed period.');
  assert.equal(heldWords({ ...paid, dismissable: false }), 'It is dated in a closed period.');
  assert.equal(heldWords(paid, paid), 'Its payment is dated in a closed period.');
  assert.equal(heldWords(late, paid), 'The invoice or its payment is dated in a closed period.');
  assert.match(lateEntryWords(late, '1 Jun'), /^It is booked on 1 Jun,/);
  assert.match(lateEntryWords(paid, '1 Jun'), /^The payment is booked on 1 Jun,/);
});

test('a newer delivery is read again before it can be decided', async () => {
  const { store, reads, words } = await opened(refusal('held_changed'));
  await store.decide('release', 'again');
  assert.equal(reads(), 2);
  assert.equal(store.chosen(), null);
  assert.equal(words(), 'A newer version of invoice A is held now. Look at it again.');
});

test('a lost answer can be sent again', async () => {
  const { store, sent, words } = await opened([503, {}]);
  await store.decide('release', 'again');
  assert.match(words(), /never booked twice/);
  await store.decide('release', 'again');
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1], sent[0]);
});

test('the next page is added after the last invoice', async () => {
  const api = new Api(async (path) => {
    const page = path.endsWith('?after=a') ? { invoices: [invoice('b')], next: null, openDay: null, ...none } : { invoices: [invoice('a')], next: 'a', openDay: null, ...none };
    return new Response(JSON.stringify(page));
  });
  const store = new HeldInvoicesStore(api);
  await store.load();
  await Promise.all([store.more(), store.more()]);
  assert.deepEqual((store.list() as Ready).invoices.map((each) => each.invoiceId), ['a', 'b']);
  assert.equal((store.list() as Ready).next, null);
});

test('a version that cannot be booked any more says to dismiss it', async () => {
  const { store, ids, words } = await opened([200, { outcome: 'stale', reason: null }]);
  await store.decide('release', 'again');
  assert.deepEqual(ids(), ['a', 'b']);
  assert.match(words(), /Dismiss it/);
});

test('an answer that is not a list of held invoices is a failure, not an endless wait', async () => {
  const bad = [null, { ...invoice('a'), total: { amount: '1'.repeat(16), currency: 'NZD' } }, { ...invoice('a'), total: { amount: '1.5', currency: 'NZD' } }, { ...invoice('a'), decimals: 5 }, { ...invoice('a'), booked: undefined }];
  const answers = [
    ...bad.map((row) => ({ invoices: [row] })),
    { startDay: 'soon' },
    { leftOut: { count: 1, invoices: [{}] } },
    { leftOut: { invoices: [] } },
  ];
  for (const answer of answers) {
    const store = new HeldInvoicesStore(new Api(async () => new Response(JSON.stringify({ invoices: [], next: null, openDay: null, ...none, ...answer }))));
    await store.load();
    assert.equal(store.list().kind, 'failed');
  }
});

test('a page asked for before the list was read again is not added to it', async () => {
  let answer: (page: Response) => void = () => {};
  const api = new Api(async (path) => {
    if (path.endsWith('?after=a')) return new Promise<Response>((done) => (answer = done));
    return new Response(JSON.stringify({ invoices: [invoice('a')], next: 'a', openDay: null, ...none }));
  });
  const store = new HeldInvoicesStore(api);
  await store.load();
  const late = store.more();
  await store.load();
  answer(new Response(JSON.stringify({ invoices: [invoice('b')], next: null, openDay: null, ...none })));
  await late;
  assert.deepEqual((store.list() as Ready).invoices.map((each) => each.invoiceId), ['a']);
  assert.equal((store.list() as Ready).next, 'a');
});

test('an answer to a decision that says nothing changes nothing', async () => {
  for (const how of ['release', 'dismiss'] as const) {
    const { store, ids, words } = await opened([200, {}]);
    await store.decide(how, 'again');
    assert.deepEqual(ids(), ['a', 'b']);
    assert.equal(store.step().kind, 'refused');
    assert.notEqual(words(), '');
  }
});

test('a next page that fails keeps what was read and can be asked again', async () => {
  const api = new Api(async (path) => {
    if (path.endsWith('?after=a')) return new Response('{}', { status: 503 });
    return new Response(JSON.stringify({ invoices: [invoice('a')], next: 'a', openDay: null, ...none }));
  });
  const store = new HeldInvoicesStore(api);
  await store.load();
  await store.more();
  const now = store.list() as Ready;
  assert.deepEqual(now.invoices.map((each) => each.invoiceId), ['a']);
  assert.equal(now.next, 'a');
  assert.ok(now.more !== 'idle' && now.more !== 'reading');
});

test('a release that lacks an account role says which', async () => {
  const lacking = { error: { code: 'refused', requestId: 'r', details: [{ code: 'no_role', value: 'sales' }] } };
  const { store, words } = await opened([400, lacking]);
  await store.decide('release', 'again');
  assert.match(words(), /the books need an account for sales.*Chart of accounts/);
});

test('those dated in a closed period are booked together on the first open day, each named', async () => {
  const closed = (id: string) => ({ ...invoice(id), reason: 'PERIOD_CLOSED' });
  const { store, sent, ids, words } = await opened(
    [200, { outcome: 'released', reason: null }],
    [200, { invoices: [closed('c'), invoice('a'), closed('d')], next: null, openDay: '2026-07-11', ...none }],
  );
  await store.bookAll('PERIOD_CLOSED', 'paid late', (day) => day);
  assert.deepEqual(sent, ['c', 'd'].map((id) => ({ invoice: id, content: 'f'.repeat(64), note: 'paid late', bookOn: '2026-07-11' })));
  assert.deepEqual(ids(), ['a']);
  assert.equal(words(), 'Booked on 2026-07-11: C, D.');
  assert.deepEqual(byReason((store.list() as Ready).invoices).map(({ reason }) => reason), ['LINES_TOTAL']);
});

const closedList = (openDay: string | null, ...ids: string[]): [number, unknown] => [200, { invoices: ids.map((id) => ({ ...invoice(id), reason: 'PERIOD_CLOSED' })), next: null, openDay, ...none }];
const released: [number, unknown] = [200, { outcome: 'released', reason: null }];
const stillClosed: [number, unknown] = [200, { outcome: 'held', reason: 'PERIOD_CLOSED' }];

async function answered(posts: [number, unknown][], first: [number, unknown], later = first) {
  const sent: unknown[] = [];
  let reads = 0;
  const api = new Api(async (_path, init) => {
    if (init.body) sent.push(JSON.parse(String(init.body)));
    const [status, body] = init.body ? posts[sent.length - 1]! : reads++ ? later : first;
    return new Response(JSON.stringify(body), { status });
  });
  const store = new HeldInvoicesStore(api);
  await store.load();
  const list = () => store.list() as Ready;
  const words = () => (store.step() as { words: string }).words;
  return { store, sent, list, words };
}

test('a batch names those already decided apart, and stops at the first failure', async () => {
  const { store, sent, list, words } = await answered([refusal('not_held'), released, [500, {}]], closedList('2026-07-11', 'c', 'd', 'e', 'f'), closedList('2026-07-11', 'e', 'f'));
  await store.bookAll('PERIOD_CLOSED', 'paid late', (day) => day);
  assert.equal(sent.length, 3);
  assert.deepEqual(list().invoices.map((each) => each.invoiceId), ['e', 'f']);
  assert.match(words(), /^Booked on 2026-07-11: D\. Already booked or dismissed: C\. Stopped at E\..*Not tried: F\.$/);
});

test('a first open day that has moved is read again', async () => {
  const batch = await answered([released, stillClosed], closedList('2026-07-11', 'c', 'd'), closedList('2026-07-15', 'd'));
  await batch.store.bookAll('PERIOD_CLOSED', 'paid late', (day) => day);
  assert.equal(batch.list().openDay, '2026-07-15');
  assert.equal(batch.words(), 'Booked on 2026-07-11: C. Still held: D.');

  const one = await answered([stillClosed], closedList('2026-07-11', 'c'), closedList('2026-07-15', 'c'));
  one.store.choose(one.list().invoices[0]!);
  await one.store.decide('release', 'paid late');
  assert.equal(one.list().openDay, '2026-07-15');
  assert.deepEqual(one.sent, [{ invoice: 'c', content: 'f'.repeat(64), note: 'paid late', bookOn: '2026-07-11' }]);
  assert.match(one.words(), /^Still held\. It is dated in a closed period\./);
});

test('only an invoice dated in a closed period starts with a note', () => {
  assert.equal(startingNote('PERIOD_CLOSED'), 'Arrived late, dated in a closed period');
  assert.equal(startingNote('NO_RATE'), '');
});

test('a batch without a note sends nothing', async () => {
  const { store, sent } = await answered([], closedList('2026-07-11', 'c', 'd'));
  await store.bookAll('PERIOD_CLOSED', '  ', (day) => day);
  assert.equal(sent.length, 0);
});

test('an open day that is not a date is a bad answer', async () => {
  const { store } = await answered([], closedList('11 July', 'c'));
  assert.equal(store.list().kind, 'failed');
});

test('a batch goes on past a newer delivery', async () => {
  const stale: [number, unknown] = [200, { outcome: 'stale', reason: null }];
  const { store, words } = await answered([refusal('held_changed'), stale, released], closedList('2026-07-11', 'c', 'd', 'e'));
  await store.bookAll('PERIOD_CLOSED', 'paid late', (day) => day);
  assert.equal(words(), 'Booked on 2026-07-11: E. Still held: C, D.');
});

test('sales from before the books are booked together, except one that looks like an open invoice', async () => {
  const early = (id: string, alike: string[] = []) => ({ ...invoice(id), reason: 'BEFORE_OPENING_UNMATCHED', alike });
  const read: [number, unknown] = [200, { invoices: [early('a'), early('b', ['INV-9']), early('c')], next: null, openDay: null, startDay: '2026-04-01', leftOut: { count: 0, invoices: [] } }];
  const { store, sent, ids, words } = await opened([200, { outcome: 'released', reason: null }], read);
  await store.bookAll('BEFORE_OPENING_UNMATCHED', 'billed in March', (day) => day);
  assert.deepEqual(sent, ['a', 'c'].map((invoice) => ({ invoice, content: 'f'.repeat(64), note: 'billed in March', bookOn: '2026-04-01' })));
  assert.deepEqual(ids(), ['b']);
  assert.equal(words(), 'Booked on 2026-04-01: A, C.');
});

test('a payment matched to an open invoice is not called a sale taken into the books', async () => {
  const early = (id: string) => ({ ...invoice(id), reason: 'BEFORE_OPENING_UNMATCHED' });
  const read: [number, unknown] = [200, { invoices: [early('a'), early('b')], next: null, openDay: null, startDay: '2026-04-01', leftOut: { count: 0, invoices: [] } }];
  const { store, words } = await opened([200, { outcome: 'matched', reason: null }], read);
  await store.bookAll('BEFORE_OPENING_UNMATCHED', 'billed in March', (day) => day);
  assert.equal(words(), 'Matched to open invoices already entered, with no sale booked again: A, B.');

  const one = await opened([200, { outcome: 'matched', reason: null }], read);
  one.store.choose(early('a') as never);
  await one.store.decide('release', 'billed in March');
  assert.match(one.words(), /is matched to the open invoice already entered\. No sale is booked again\.$/);

  const other: [number, unknown] = [200, { outcome: 'matched', reason: null, customer: 'Exampel Limited' }];
  const spelt = await opened(other, read);
  spelt.store.choose(early('a') as never);
  await spelt.store.decide('release', 'billed in March');
  assert.match(spelt.words(), /is matched to the open invoice already entered for Exampel Limited\. No sale is booked again\.$/);
  const batch = await opened(other, read);
  await batch.store.bookAll('BEFORE_OPENING_UNMATCHED', 'billed in March', (day) => day);
  assert.equal(batch.words(), 'Matched to open invoices already entered, with no sale booked again: A (entered for Exampel Limited), B (entered for Exampel Limited).');
  const same = await opened([200, { outcome: 'matched', reason: null, customer: ` ${invoice('a').customer.toUpperCase()} ` }], read);
  await same.store.bookAll('BEFORE_OPENING_UNMATCHED', 'billed in March', (day) => day);
  assert.equal(same.words(), 'Matched to open invoices already entered, with no sale booked again: A, B.');
  assert.match(reasonWords('DISMISSED_BEFORE'), /^You left an earlier copy/);
});

test('a release stopped by a differing open invoice says which and how, and a batch goes on', async () => {
  const value = 'but another amount (1.00, not 115.00)';
  const differs: [number, unknown] = [400, { error: { code: 'refused', requestId: 'r', details: [{ code: 'open_item_differs', value }] } }];
  const { store, words } = await opened(differs);
  await store.decide('release', 'billed in March');
  assert.equal(words(), `It was not booked: open invoice A has this number ${value}. Remove it in Settings, Unpaid invoices and bills, add it again as it should be, then press again.`);

  const batch = await answered([differs, released], closedList('2026-07-11', 'c', 'd'), closedList('2026-07-11', 'c'));
  await batch.store.bookAll('PERIOD_CLOSED', 'paid late', (day) => day);
  assert.equal(batch.words(), 'Booked on 2026-07-11: D. Still held: C.');
});

test('one invoice to book together is spoken of as one', () => {
  assert.equal(bookAllWords(1, false, '1 Apr'), 'Book this one on 1 Apr');
  assert.equal(bookAllWords(2, false, '1 Apr'), 'Book these 2 on 1 Apr');
  assert.equal(bookAllWords(2, true, '1 Apr'), 'Book all 2 on 1 Apr');
  for (const words of [batchDayWords('1 Apr', 1), lateDayWords('1 Apr', 1), asideWords(1)]) assert.doesNotMatch(words, /They|each|Those|them/);
  assert.match(batchDayWords('1 Apr', 2), /^They .* each sale/);
  assert.match(leavesOutWords(1), /the payment on it that is not in your books/);
  assert.match(leavesOutWords(1), /While the invoice still owes that much, one can be booked later with Book it after all/);
  assert.match(leavesOutWords(3), /the 3 payments on it that are not/);
  const books = 'Try to book it takes everything new on the invoice, ';
  assert.equal(leftAgainWords(1, 1), `${books}this payment included. Dismiss leaves the payment out again.`);
  assert.equal(leftAgainWords(2, 2), `${books}these payments included. Dismiss leaves the payments out again.`);
  assert.equal(leftAgainWords(1, 2), `${books}this payment included. Dismiss leaves this payment out again, and the other payment on it that is not in your books.`);
  assert.equal(leftAgainWords(1, 3), `${books}this payment included. Dismiss leaves this payment out again, and the 2 other payments on it that are not in your books.`);
  assert.equal(leftBeforeWords(['p1']), 'You left payment p1 out before. It has come again with another amount or date.');
});
