import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { draftRow, draftView, mayDiscard } from './draft-view.ts';
import { discardDraft, oneDraft, type BillDraft } from './drafts-api.ts';
import { DraftsStore, type Drafts } from './drafts-state.ts';

type Ready = Extract<Drafts, { kind: 'ready' }>;

const books = { currency: 'NZD', decimals: 2, today: '2026-08-10' };
const line = { description: null, account: null, amount: null, taxCode: null, tax: null };
const empty: BillDraft = { id: 'd', revision: 1, supplier: null, number: null, date: null, dueDate: null, currency: null, reference: null, note: null, lines: [] };
const full: BillDraft = {
  ...empty,
  supplier: 'Harbour Supplies',
  number: 'HS-77',
  date: '2026-07-01',
  lines: [
    { ...line, account: '5000', amount: '11500', taxCode: 'standard_purchase', tax: '1500' },
    { ...line, description: 'Delivery', account: '9999', amount: '-500' },
    line,
  ],
};

const answering = (...bodies: unknown[]) => {
  const asked: string[] = [];
  const api = new Api(async (path) => {
    asked.push(String(path));
    return new Response(JSON.stringify(bodies.shift()), { headers: { 'content-type': 'application/json' } });
  });
  return { api, asked };
};

test('a draft shows its lines with account names, tax words and a total of what is filled in', () => {
  const shown = draftView(full, new Map([['5000', 'Purchases']]), books);
  assert.equal(shown.title, 'Draft bill HS-77 Harbour Supplies');
  assert.deepEqual([shown.totalName, shown.total], ['Total so far NZD', '110.00']);
  assert.equal(draftView({ ...full, lines: full.lines.slice(0, 2) }, new Map(), books).totalName, 'Total NZD');
  assert.deepEqual(shown.lines, [
    { what: 'Purchases', under: '5000 Purchases, Purchase with GST, tax 15.00', amount: '115.00' },
    { what: 'Delivery', under: '9999', amount: '−5.00' },
    { what: 'No description', under: 'No account', amount: 'No amount' },
  ]);
  assert.deepEqual(shown.about.map(({ label, value }) => `${label}: ${value}`), ['Supplier: Harbour Supplies', 'Bill number: HS-77', 'Bill date: 1 Jul', 'Due: No due date']);
});

test('what a draft does not have yet is said, and a foreign total carries its currency', () => {
  assert.deepEqual(draftRow(empty, books), { id: 'd', name: 'No supplier yet', number: 'No number', day: 'Not given', under: 'No number, no date', total: 'Not given' });
  const foreign = { ...full, currency: 'USD' };
  assert.equal(draftRow(foreign, books).total, '110.00 USD');
  assert.equal(draftRow({ ...full, currency: 'XAU' }, books).total, 'Unreadable');
});

test('an answer that is not a draft is refused', async () => {
  for (const wrong of [{ ...full, revision: '1' }, { ...full, lines: [{ ...line, amount: 115 }] }, { ...full, supplier: 4 }, { ...full, lines: [{ ...line, amount: '1.5' }] }, { ...full, lines: [{ ...line, tax: '1'.repeat(16) }] }, { ...full, lines: [{ ...line, amount: '1'.repeat(16) }] }, {}]) {
    await assert.rejects(oneDraft(answering(wrong).api, 'd'), (error) => error instanceof ApiError && error.code === 'bad_answer');
  }
});

test('more drafts are read after the ones shown, from where the last page stopped', async () => {
  const { api, asked } = answering({ drafts: [full], next: 'a b' }, { drafts: [{ ...empty, id: 'e' }], next: null });
  const store = new DraftsStore(api);
  await store.load();
  await store.more();
  assert.deepEqual((store.list() as Ready).drafts.map(({ id }) => id), ['d', 'e']);
  assert.deepEqual(asked, ['/api/purchases/drafts', '/api/purchases/drafts?after=a+b']);
});

test('a page that cannot be read says so, and keeps the drafts already shown', async () => {
  const { api } = answering({}, { drafts: [full], next: 'n' }, {});
  const store = new DraftsStore(api);
  await store.load();
  assert.equal(store.list().kind, 'failed');
  await store.load();
  await store.more();
  const list = store.list() as Ready;
  assert.deepEqual([list.drafts.length, list.next, (list.more as ApiError).code], [1, 'n', 'bad_answer']);
});

test('discarding is offered only with the permission, and asks for the draft by its id', async () => {
  assert.deepEqual([mayDiscard(['purchases.drafts.write']), mayDiscard(['purchases.read']), mayDiscard(undefined)], [true, false, false]);
  const { api, asked } = answering({});
  await discardDraft(api, 'a/b');
  assert.deepEqual(asked, ['/api/purchases/drafts/a%2Fb/discard']);
});
