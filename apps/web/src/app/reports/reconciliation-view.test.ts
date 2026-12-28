import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BankReconciliation, Money } from '../../../../../libs/api/src/routes.ts';
import { reconciliationView, statementGiven, statementTyped } from './reconciliation-view.ts';

const nzd = (amount: string): Money => ({ amount, currency: 'NZD' });

const report: BankReconciliation = {
  date: '2026-04-30',
  account: { id: 'a', code: '1000', label: 'Everyday account' },
  currency: 'NZD',
  decimals: 2,
  books: nzd('89900'),
  statement: { amount: nzd('125300'), from: 'typed' },
  difference: nzd('35400'),
  groups: [{ why: 'line_later', total: nzd('30000'), items: [{ date: '2026-04-29', otherDate: '2026-05-02', description: 'Transfer', amount: nzd('30000'), lineId: 'l', entryId: 'e' }] }],
  unexplained: nzd('5400'),
  causes: ['opening', 'missing_lines'],
  opening: { date: '2026-04-01', amount: nzd('100000') },
  newestLine: '2026-04-29',
  unsettled: { count: 0, postings: [] },
  closedThrough: null,
};

test('the page says the three balances, each item and what is not explained with its likely causes', () => {
  const view = reconciliationView(report);
  assert.deepEqual(view.balances.map(({ value }) => value), ['1,253.00', '899.00', '354.00']);
  const way = { path: '/bank/lines', query: { account: 'a', line: 'l', show: 'all' } };
  assert.deepEqual(view.groups[0]!.items[0], { key: 'l e', date: '29 Apr 2026', other: 'bank line 2 May 2026', description: 'Transfer', way, amount: '300.00' });
  assert.equal(view.unexplained, '54.00');
  assert.equal(view.causes, 'Perhaps the opening balance is wrong, or days are missing from the bank lines. The newest bank line is of 29 Apr 2026.');
  assert.equal(view.ask, '');
  assert.equal(view.agreed, '');
});

test('without a statement there is no difference, and the page asks for one', () => {
  const view = reconciliationView({ ...report, statement: null, difference: null, unexplained: null, causes: [], groups: [] });
  assert.deepEqual(view.balances.map(({ key, value }) => [key, value]), [['statement', 'Not given'], ['books', '899.00']]);
  assert.equal(view.ask, 'Type the balance on the statement to see the difference.');
  assert.deepEqual([view.unexplained, view.causes, view.agreed], ['', '', '']);
});

test('agreement is said only when nothing is listed', () => {
  const view = reconciliationView({ ...report, difference: nzd('0'), unexplained: nzd('0'), causes: [], groups: [] });
  assert.equal(view.agreed, 'The books agree with the statement.');
  assert.equal(view.unexplained, '0.00');
  assert.equal(reconciliationView({ ...report, difference: nzd('0') }).agreed, '');
});

test("the feed's balance says where it is from, and a later booking says when", () => {
  const item = { date: '2026-04-30', otherDate: '2026-05-01', description: 'Card', amount: nzd('-500'), lineId: 'c', entryId: null };
  const view = reconciliationView({ ...report, statement: { amount: nzd('125300'), from: 'feed', at: '2026-04-30T11:00:00Z' }, groups: [{ why: 'entry_later', total: nzd('-500'), items: [item] }] });
  assert.equal(view.balances[0]!.label, 'On the statement, from the bank feed');
  assert.equal(view.groups[0]!.items[0]!.other, 'booked 1 May 2026');
});

test('a typed balance becomes minor units, empty is none, and anything else is refused', () => {
  assert.deepEqual(statementTyped(' 1,253.00 ', 2), { statement: '125300' });
  assert.deepEqual(statementTyped('-0.5', 2), { statement: '-50' });
  assert.deepEqual(statementTyped('', 2), { statement: undefined });
  assert.equal(statementTyped('12.345', 2), undefined);
  assert.equal(statementTyped('10,000,000,000,000.00', 2), undefined);
  assert.equal(statementGiven('1e3'), undefined);
});

test('what is waiting, refused or closed is said above the figures', () => {
  const view = reconciliationView({ ...report, closedThrough: '2026-04-30', unsettled: { count: 2, postings: [{ state: 'refused' }, { state: 'pending' }] as BankReconciliation['unsettled']['postings'] } });
  assert.match(view.warnings.join(), /1 booking refused/);
  assert.match(view.waiting, /1 more booking/);
  assert.match(view.closed, /closed through 30 Apr 2026/);
});

test('each item leads to where it can be dealt with', () => {
  const item = { date: '2026-04-10', otherDate: null, description: '', amount: nzd('-500'), lineId: null, entryId: 'e' };
  const ways = (why: 'no_line' | 'refused', lineId: string | null) =>
    reconciliationView({ ...report, groups: [{ why, total: nzd('-500'), items: [{ ...item, lineId }] }] }).groups[0]!.items[0]!;
  assert.deepEqual(ways('refused', 'c').way, { path: '/overview/refused', query: {} });
  const query = { account: '1000', from: '2026-04-10', to: '2026-04-10', asOf: '2026-04-30', back: 'bank-reconciliation', bank: 'a', statement: '125300' };
  assert.deepEqual(ways('no_line', null).way, { path: '/reports/account-lines', query });
  assert.equal(ways('no_line', null).description, 'No description');
});
