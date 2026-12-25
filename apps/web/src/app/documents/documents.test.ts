import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import type { DocumentRow } from './documents-api.ts';
import { DocumentsStore, type DocumentsList } from './documents-state.ts';
import { documentLine, paymentLines } from './documents-view.ts';

type Ready = Extract<DocumentsList, { kind: 'ready' }>;

const money = (amount: string, currency = 'NZD') => ({ amount, currency });
const books = { currency: 'NZD', today: '2026-08-10' };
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
  owing: money('23000'),
  notBooked: money('0'),
  ...rest,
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
  assert.deepEqual(due(null), ['No due date, 40 days overdue from its date', true]);
  assert.deepEqual(due(null, '0'), ['No due date', false]);
});

test('another currency is named, unknown decimals are not guessed, and a payment not in the books is said', () => {
  const shown = documentLine(row('a', { owing: money('-500', 'AUD'), notBooked: money('11500') }), 'sales', books);
  assert.equal(shown.owing, '−5.00 AUD');
  assert.equal(shown.overpaid, true);
  assert.equal(shown.notBooked, '115.00 of payments is not in the books.');
  assert.equal(documentLine(row('a', { decimals: null, number: '', party: '' }), 'purchases', books).total, 'Unreadable');
  assert.equal(documentLine(row('a', { number: '', party: '' }), 'purchases', books).name, 'Bill with no number');
  const payments = [{ date: '2026-07-22', amount: money('11500'), from: 'bank' as const, booked: 'not_booked' as const }];
  assert.deepEqual(paymentLines({ ...row('a'), payments }, 'sales', books), [
    { day: '22 Jul', from: 'Bank line', state: 'Not in the books: the ledger did not take it', wrong: true, amount: '115.00' },
  ]);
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

test('a payment that does not read as one is refused', async () => {
  const payment = { date: '2026-07-22', amount: money('1'), from: 'bank', booked: 'booked' };
  for (const wrong of [null, { ...payment, date: 1 }, { ...payment, amount: money('1.5') }, { ...payment, from: 'cash' }, { ...payment, booked: 'refused' }]) {
    const { api } = server({ '/api/sales/invoices/a': { ...row('a'), payments: [wrong] } });
    const store = new DocumentsStore(api, 'sales');
    await store.toggle('a');
    assert.equal(store.open()?.kind, 'failed');
  }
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

test('one document is open at a time, and a late answer for another is dropped', async () => {
  const answers: Record<string, () => void> = {};
  const api = new Api((path) => {
    if (path.endsWith('/gone')) return Promise.resolve(new Response('{}', { status: 404 }));
    if (path === '/api/sales/invoices') return Promise.resolve(new Response('{"documents":[],"next":null}'));
    const id = path.split('/').at(-1)!;
    return new Promise((answer) => (answers[id] = () => answer(new Response(JSON.stringify({ ...row(id), payments: [] })))));
  });
  const store = new DocumentsStore(api, 'sales');
  const first = store.toggle('a');
  const second = store.toggle('b');
  answers.b!();
  await second;
  answers.a!();
  await first;
  assert.deepEqual([store.open()?.id, store.open()?.kind], ['b', 'ready']);
  await store.toggle('b');
  assert.equal(store.open(), null);
  await store.toggle('gone');
  assert.equal(store.open()?.kind, 'failed');
});
