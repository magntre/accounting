import assert from 'node:assert/strict';
import test from 'node:test';
import type { Database } from '../database/database.ts';
import { dated, menuFigures } from './figures.ts';
import { briefRefused, explain, listRefused, whatOf, type Subject } from './refused.ts';

test('a figure nobody may open is left out, not zero, and nothing is read for it', async () => {
  const untouched = { withTenant: () => Promise.reject(new Error('must not read')) } as unknown as Database;
  assert.deepEqual(await menuFigures(untouched, 'tenant', () => false, new Date()), {});
  const counting = { withTenant: async () => 3 } as unknown as Database;
  const may = (permission: string) => permission === 'invoices.held.read';
  assert.deepEqual(await menuFigures(counting, 'tenant', may, new Date()), { heldInvoices: 3 });
});

test('days to a return count from today, below zero once it is late', () => {
  const period = { start: '2026-09-01', end: '2026-10-31', due: '2026-11-30' };
  assert.equal(dated(period, '2026-11-27').days, 3);
  assert.equal(dated(period, '2026-11-30').days, 0);
  assert.equal(dated(period, '2026-12-26').days, -26);
  assert.equal(dated(period, '2026-12-26', '2026-08-31').beforeBooks, undefined);
  assert.equal(dated(period, '2026-12-26', '2026-09-01').beforeBooks, true);
});

test('a refused or conflicting booking says why and what can be done', () => {
  const said = (kind: string, state: 'refused' | 'conflicted', refusal: string | null) => Object.values(explain({ kind, state, refusal }));
  assert.deepEqual(said('journal', 'refused', 'PERIOD_LOCKED through 2026-03-31'), [
    'The period is closed through 31 Mar 2026.',
    'Enter the journal again.',
  ]);
  assert.deepEqual(said('reversal', 'refused', 'ALREADY_REVERSED by x'), [
    'The entry was already reversed in the ledger.',
    'Ask your operator: nothing is booked for it.',
  ]);
  assert.deepEqual(said('invoice', 'refused', null), [
    'The ledger did not take it.',
    'Book it on the Held invoices page.',
  ]);
  assert.equal(said('journal', 'refused', 'UNBALANCED')[0], 'The ledger did not take it: its debits and credits are not equal.');
  assert.equal(said('journal', 'refused', 'SOMETHING_NEW')[0], 'The ledger did not take it. Tell the person who runs the server this code: SOMETHING_NEW.');
  assert.match(said('bank', 'conflicted', null).join(' '), /different entry[^]*compare the books/);
});

test('a refused booking is named by what it is about', () => {
  const none = { reversal: false, line: null, journal: null, run: null, paidOn: null, from: null, to: null, number: null, party: null };
  const named = (subject: Partial<Subject> & { kind: string }) => whatOf({ ...none, ...subject });
  assert.deepEqual(
    [
      named({ kind: 'invoice', number: 'INV-7', party: 'Harbour Cafe' }),
      named({ kind: 'payment', number: 'INV-7', party: 'Harbour Cafe' }),
      named({ kind: 'credit', number: 'INV-7', party: 'Harbour Cafe' }),
      named({ kind: 'bank', line: 'Rent' }),
      named({ kind: 'journal', journal: 'Accrual' }),
      named({ kind: 'pay_run', run: 'w7', paidOn: '2026-02-27' }),
      named({ kind: 'pay_run', run: 'w7', paidOn: '2026-02-27', periodFrom: '2026-02-09', periodTo: '2026-02-22' }),
      named({ kind: 'pay_run', reversal: true, run: 'w8', paidOn: '2026-02-27', correction: true, tellingTotal: '412000', currency: 'NZD' }),
      named({ kind: 'return', from: '2026-01-01', to: '2026-02-28' }),
      named({ kind: 'return', reversal: true, from: '2026-01-01', to: '2026-02-28' }),
      named({ kind: 'invoice', reversal: true, number: 'INV-7', party: 'Harbour Cafe' }),
      named({ kind: 'opening' }),
      named({ kind: 'bill', number: '', party: 'Market Stall' }),
      named({ kind: 'opening', gstMove: true }),
      named({ kind: 'opening', reversal: true, gstMove: true }),
    ],
    [
      'Invoice INV-7, Harbour Cafe',
      'Payment for invoice INV-7, Harbour Cafe',
      'Credit note on invoice INV-7, Harbour Cafe',
      'Bank line: Rent',
      'Journal: Accrual',
      'Pay run paid 27 Feb 2026',
      'Pay run paid 27 Feb 2026, for 9 Feb 2026 to 22 Feb 2026',
      'Reversal of pay run paid 27 Feb 2026, correction, 4120.00 NZD',
      'GST return, 1 Jan 2026 to 28 Feb 2026',
      'Reversal of GST return, 1 Jan 2026 to 28 Feb 2026',
      'Reversal of invoice INV-7, Harbour Cafe',
      'Opening balances',
      'Bill with no number, Market Stall',
      'Move of GST on unpaid invoices and bills',
      'Reversal of move of GST on unpaid invoices and bills',
    ],
  );
});

test('an amount in a currency the books do not know has no decimals, not a missing field', async () => {
  const posting = { id: 'p', key: 'k', kind: 'bank', date: '2026-02-20', state: 'refused', refusal: null, total: 1 };
  const answers = [[posting], [{ posting: 'p', currency: 'XXX', amount: '5' }], []];
  const client = { query: async () => ({ rows: answers.shift() }) } as unknown as Parameters<typeof listRefused>[0];
  const { bookings } = await listRefused(client, 'tenant');
  assert.deepEqual(bookings[0]?.amounts, [{ total: { amount: '5', currency: 'XXX' }, decimals: null }]);
});

test('a refused booking is told briefly without the names of what it is about', async () => {
  const posting = { id: 'p', key: 'k', kind: 'invoice', date: '2026-02-20', state: 'refused', refusal: null, total: 1 };
  const subject = { id: 'p', kind: 'invoice', reversal: false, line: null, journal: null, run: null, paidOn: null, from: null, to: null, number: 'INV-7', party: 'Harbour Cafe', document: 'd', typed: true };
  const answers = [[posting], [{ posting: 'p', currency: 'NZD', amount: '500' }], [subject]];
  const client = { query: async () => ({ rows: answers.shift() }) } as unknown as Parameters<typeof briefRefused>[0];
  assert.deepEqual(await briefRefused(client, 'tenant'), {
    total: 1,
    bookings: [{ kind: 'Invoice', date: '2026-02-20', amounts: [{ total: { amount: '500', currency: 'NZD' }, decimals: 2 }], state: 'refused', reason: 'The ledger did not take it.', action: 'Book it again. Nothing is owed on it until the books take it.' }],
  });
});

test('a refused booking nothing is known about is told by its kind', async () => {
  const posting = { id: 'p', key: 'k', kind: 'bill', date: '2026-02-20', state: 'conflicted', refusal: null, total: 130 };
  const answers = [[posting], [{ posting: 'p', currency: 'JPY', amount: '500' }], []];
  const client = { query: async () => ({ rows: answers.shift() }) } as unknown as Parameters<typeof briefRefused>[0];
  const { total, bookings } = await briefRefused(client, 'tenant');
  assert.deepEqual([total, bookings[0]!.kind, bookings[0]!.amounts], [130, 'Bill', [{ total: { amount: '500', currency: 'JPY' }, decimals: null }]]);
});
