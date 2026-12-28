import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { AccountLine, AccountLinesPage } from '../../../../../libs/api/src/routes.ts';
import { accountLinesView } from './account-lines-view.ts';
import { dayAsked, periodAsked, unsettledNotes, yearUpTo } from './report-texts.ts';

const line = (changed: Partial<AccountLine>): AccountLine => ({ date: '2026-03-02', entryId: 'e', key: 'invoice:7', kind: null, description: null, bankLineId: null, contact: null, note: null, documents: [], decimals: 2, debit: { amount: '100', currency: 'NZD' }, credit: null, ...changed });
const page = (lines: AccountLine[], changed: Partial<AccountLinesPage> = {}): AccountLinesPage => ({
  account: { code: '1000', name: 'Everyday account', type: 'asset' },
  from: '2025-04-01',
  to: '2026-03-31',
  balanceBefore: [],
  balanceAtEnd: [],
  changedWhileReading: false,
  lines,
  next: null,
  final: false,
  lockedThrough: '',
  unsettled: { count: 0, postings: [] },
  closedThrough: null,
  ...changed,
});

test('a line is named by its kind, and by its system reference when the kind is not known', () => {
  const shut = accountLinesView(page([], { closedThrough: '2026-09-30' }));
  assert.ok(shut.title.endsWith('The books are closed through 30 Sep 2026. They can be opened again in Settings, Close the books.'), shut.title);
  assert.equal(shut.closed, '');
  assert.equal(accountLinesView(page([], { closedThrough: '2026-02-28' })).closed, 'The books are closed through 28 Feb 2026. They can be opened again in Settings, Close the books.');
  const view = accountLinesView(page([line({ kind: 'bank' }), line({ entryId: 'f' }), line({ entryId: 'g', key: 'other:1', kind: 'constructor' })]));
  assert.deepEqual(view.rows.map(({ what }) => what), ['Bank line', 'Entry, system reference invoice:7', 'Entry, system reference other:1']);
  assert.equal(view.caption, 'Amounts in NZD');
  assert.equal(view.title, '1 Apr 2025 to 31 Mar 2026. These figures may still change.');
  assert.match(accountLinesView(page([], { final: true })).title, /Final: the ledger takes no more entries for this period\.$/);
});

test('a line says what the bank said and which documents it paid', () => {
  const documents = [{ id: 'd', kind: 'invoice', number: 'INV-7', party: 'Kauri Cafe' }, { id: 'e', kind: 'bill', number: 'B-2', party: 'Rimu Supplies' }];
  const [paid, reversed] = accountLinesView(page([line({ kind: 'bank', description: 'DEPOSIT 7', documents }), line({ entryId: 'f', kind: 'reversal', description: 'DEPOSIT 7' })])).rows;
  assert.deepEqual([paid!.what, paid!.documents], ['DEPOSIT 7', 'Invoice INV-7, Kauri Cafe; Bill B-2, Rimu Supplies']);
  assert.deepEqual([reversed!.what, reversed!.documents], ['Reversal: DEPOSIT 7', '']);
});

test('the balances stand before and after the lines, and say when there is nothing or they are not known', () => {
  const debit = { amount: '500', currency: 'NZD' };
  const held = accountLinesView(page([], { balanceBefore: [{ currency: 'NZD', decimals: 2, debit, credit: null }] }));
  assert.deepEqual(held.before, [{ label: 'Balance before 1 Apr 2025', debit: '5.00', credit: '' }]);
  assert.deepEqual(held.atEnd, [{ label: 'Balance at 31 Mar 2026: nothing', debit: '', credit: '' }]);
  assert.equal(held.caption, 'Amounts in NZD');
  assert.equal(held.unsummed, '');
  const unknown = accountLinesView(page([], { balanceBefore: null, balanceAtEnd: null, changedWhileReading: true }));
  assert.equal(unknown.before[0]!.label, 'Balance before 1 Apr 2025: not known');
  assert.match(unknown.unsummed, /could not be added up/);
  assert.match(unknown.changed, /Press Show/);
  const two = [{ currency: 'NZD', decimals: 2, debit, credit: null }, { currency: 'JPY', decimals: 0, debit: null, credit: { amount: '7', currency: 'JPY' } }];
  const half = accountLinesView(page([], { balanceBefore: two, balanceAtEnd: null }));
  assert.deepEqual(half.before.map((row) => [row.debit, row.credit]), [['5.00 NZD', ''], ['', '7 JPY']]);
  assert.match(half.unsummed, /could not be added up/);
});

test('the end balance says so while lines in between are not shown yet', () => {
  const view = accountLinesView(page([], { next: 'more' }));
  assert.match(view.atEnd[0]!.label, /^Balance at 31 Mar 2026.* \(lines in between are not shown yet\)$/);
  assert.doesNotMatch(view.before[0]!.label, /in between/);
  const side = (currency: string) => ({ currency, decimals: 2, debit: { amount: '500', currency }, credit: null });
  const two = accountLinesView(page([], { next: 'more', balanceAtEnd: [side('NZD'), side('AUD')] }));
  const label = 'Balance at 31 Mar 2026 (lines in between are not shown yet)';
  assert.deepEqual(two.atEnd, [
    { label, debit: '5.00 NZD', credit: '' },
    { label, debit: '5.00 AUD', credit: '' },
  ]);
});

test('currencies are told apart, and what the lines leave out is said', () => {
  const view = accountLinesView(page([line({}), line({ entryId: 'f', debit: null, credit: { amount: '5', currency: 'JPY' }, decimals: 0 })], { unsettled: { count: 2, postings: [] } }));
  assert.deepEqual(view.rows.map(({ debit, credit }) => [debit, credit]), [['1.00 NZD', ''], ['', '5 JPY']]);
  assert.match(view.refused, /^2 bookings are not in the books\. Not all/);
  assert.equal(accountLinesView(page([])).empty, true);
});

test('the period shown first is the year up to the day', () => {
  assert.equal(yearUpTo('2026-03-31'), '2025-04-01');
  assert.equal(yearUpTo('2024-02-29'), '2023-03-01');
});

test('only a refused booking is a fault; waiting ones are said calmly', () => {
  const posting = (state: 'pending' | 'refused' | 'conflicted') => ({ key: 'k', date: '2026-03-30', state, refusal: null });
  assert.deepEqual(unsettledNotes({ count: 1, postings: [posting('pending')] }), { refused: '', waiting: '1 booking is still on the way to the ledger and not in these figures yet.' });
  assert.deepEqual(unsettledNotes({ count: 3, postings: [posting('refused'), posting('pending'), posting('pending')] }), {
    refused: '1 booking refused by the ledger is not in these figures. See Refused bookings, from Summary.',
    waiting: '2 more bookings are still on the way to the ledger and not in these figures yet.',
  });
  assert.match(unsettledNotes({ count: 101, postings: [posting('pending')] }).refused, /^101 bookings are not in these figures/);
  assert.equal(
    unsettledNotes({ count: 200, postings: [posting('conflicted'), posting('refused')] }).refused,
    'At least 1 booking refused by the ledger is not in these figures. See Refused bookings, from Summary. At least 1 booking differs from what the ledger already holds. Check the books before entering it again.',
  );
  assert.deepEqual(unsettledNotes({ count: 2, postings: [posting('conflicted'), posting('conflicted')] }), {
    refused: '2 bookings differ from what the ledger already holds. Check the books before entering them again.',
    waiting: '',
  });
});

test('a date in the address that is no date is passed over', () => {
  assert.deepEqual(periodAsked('x', 'abc', '2026-03-31'), { from: '2025-04-01', to: '2026-03-31' });
  assert.deepEqual(periodAsked('2026-01-01', '2026-13-45', '2026-03-31'), { from: '2026-01-01', to: '2026-03-31' });
  assert.deepEqual(periodAsked(undefined, '2024-02-29', '2026-03-31'), { from: '2023-03-01', to: '2024-02-29' });
});

test('a figure in a currency with unknown places is shown in whole units', () => {
  assert.equal(accountLinesView(page([line({ decimals: null, debit: { amount: '1200', currency: 'NZD' } })])).rows[0]!.debit, '1,200');
});

test('a day in the address is taken only when it reads as a day', () => {
  assert.equal(dayAsked('2026-03-31'), '2026-03-31');
  assert.equal(dayAsked('31/03/2026'), undefined);
  assert.equal(dayAsked(undefined), undefined);
});

test('every kind of entry the server books has words', () => {
  const source = readFileSync(new URL('../../../../accounting/src/books/reversal.ts', import.meta.url), 'utf8');
  const [, members = ''] = /\n {2}kind: ([^;]+);/.exec(source) ?? [];
  const kinds = [...members.matchAll(/'([a-z_]+)'/g)].map(([, kind]) => kind!);
  assert.ok(kinds.length > 10);
  assert.deepEqual(kinds.filter((kind) => accountLinesView(page([line({ kind })])).rows[0]!.what.startsWith('Entry')), []);
});

test('the lines of a pay run and of its reversal lead to the run, for someone who may read runs', () => {
  const lines = page([line({ key: 'acc:pay-run/2026-09' }), line({ key: 'acc:pay-run/2026-09/void' }), line({ key: 'acc:journal/x' })]);
  assert.deepEqual(accountLinesView(lines, true).rows.map(({ payRun }) => payRun), ['2026-09', '2026-09', undefined]);
  assert.deepEqual(accountLinesView(lines).rows.map(({ payRun }) => payRun), [undefined, undefined, undefined]);
});
