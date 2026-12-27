import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { HeldInvoicesStore, type HeldList } from './held-state.ts';
import { reasonWords } from './held-texts.ts';

type Ready = Extract<HeldList, { kind: 'ready' }>;

const invoice = (invoiceId: string) => ({ invoiceId, content: 'f'.repeat(64), number: invoiceId.toUpperCase(), customer: 'Example Ltd', date: '2026-07-01', total: { amount: '11500', currency: 'NZD' }, decimals: 2, reason: 'LINES_TOTAL' });
const listed: [number, unknown] = [200, { invoices: [invoice('a'), invoice('b')], next: null }];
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
  assert.equal(words(), 'Invoice A is taken into the books.');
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
});

test('a dismissed invoice, or one decided elsewhere, leaves the list', async () => {
  for (const answer of [[200, { dismissed: true }], refusal('not_held')] as [number, unknown][]) {
    const { store, ids } = await opened(answer);
    await store.decide('dismiss', 'sent twice');
    assert.deepEqual(ids(), ['b']);
    assert.equal(store.chosen(), null);
  }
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
    const page = path.endsWith('?after=a') ? { invoices: [invoice('b')], next: null } : { invoices: [invoice('a')], next: 'a' };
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
  const bad = [null, { ...invoice('a'), total: { amount: '1'.repeat(16), currency: 'NZD' } }, { ...invoice('a'), total: { amount: '1.5', currency: 'NZD' } }, { ...invoice('a'), decimals: 5 }];
  for (const row of bad) {
    const store = new HeldInvoicesStore(new Api(async () => new Response(JSON.stringify({ invoices: [row], next: null }))));
    await store.load();
    assert.equal(store.list().kind, 'failed');
  }
});

test('a page asked for before the list was read again is not added to it', async () => {
  let answer: (page: Response) => void = () => {};
  const api = new Api(async (path) => {
    if (path.endsWith('?after=a')) return new Promise<Response>((done) => (answer = done));
    return new Response(JSON.stringify({ invoices: [invoice('a')], next: 'a' }));
  });
  const store = new HeldInvoicesStore(api);
  await store.load();
  const late = store.more();
  await store.load();
  answer(new Response(JSON.stringify({ invoices: [invoice('b')], next: null })));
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
    return new Response(JSON.stringify({ invoices: [invoice('a')], next: 'a' }));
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
