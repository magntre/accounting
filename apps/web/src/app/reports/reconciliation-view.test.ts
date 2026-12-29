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
  reconciled: null,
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

const settled: BankReconciliation = { ...report, difference: nzd('30000'), unexplained: nzd('0'), causes: [] };

test('a day can be recorded once the difference is explained and every line is booked', () => {
  const view = reconciliationView(settled, 'UTC', '2026-05-03');
  assert.deepEqual(view.record.asked, { account: 'a', date: '2026-04-30', statement: '125300', books: '89900' });
  assert.equal(view.record.label, 'Record as reconciled to 1,253.00');
  assert.equal(view.record.note, 'This records it with 354.00 of differences explained. The books hold 899.00.');
  const uncoded = { why: 'uncoded' as const, total: nzd('0'), items: [] };
  for (const unfit of [report, { ...settled, groups: [uncoded] }, { ...settled, groups: [{ ...uncoded, why: 'differs' as const }] }]) {
    const { record } = reconciliationView(unfit, 'UTC', '2026-05-03');
    assert.equal(record.asked, null);
    assert.match(record.needs, /nothing is left unexplained/);
  }
  for (const running of ['2026-04-30', '2026-04-29']) {
    const { record } = reconciliationView(settled, 'UTC', running);
    assert.deepEqual([record.asked, record.needs], [null, 'This can be recorded as reconciled once this day is over.']);
  }
  assert.deepEqual(reconciliationView({ ...settled, statement: null }, 'UTC', '2026-05-03').record, { asked: null, label: '', note: '', needs: '' });
  assert.equal(reconciliationView({ ...settled, books: nzd('125300') }, 'UTC', '2026-05-03').record.note, '');
});

test('the record says who and when, and what changed up to that day since', () => {
  const kept = { id: 'r', date: '2026-04-30', statement: nzd('125300'), books: nzd('89900'), by: 'Aroha', at: '2026-05-01T23:00:00Z', changed: null };
  const unchanged = reconciliationView({ ...settled, reconciled: kept }, 'Pacific/Auckland', '2026-05-03');
  assert.deepEqual(unchanged.reconciled, { id: 'r', said: 'Reconciled to 1,253.00 at the end of 30 Apr 2026, with 354.00 of differences explained. The books held 899.00. Recorded by Aroha on 2 May 2026.', changed: [] });
  const agreed = reconciliationView({ ...settled, reconciled: { ...kept, books: nzd('125300') } }, 'Pacific/Auckland', '2026-05-03');
  assert.equal(agreed.reconciled!.said, 'Reconciled to 1,253.00 at the end of 30 Apr 2026. Recorded by Aroha on 2 May 2026.');
  const above = reconciliationView({ ...settled, reconciled: { ...kept, books: nzd('130000') } }, 'Pacific/Auckland', '2026-05-03');
  assert.match(above.reconciled!.said, /, with 47\.00 of differences explained\. The books held 1,300\.00\./);
  assert.equal(unchanged.record.asked, null);
  const moved = reconciliationView({ ...settled, reconciled: { ...kept, changed: { books: nzd('90000'), lines: true } } }, 'UTC', '2026-05-03');
  assert.deepEqual(moved.reconciled!.changed, [
    'The books up to that day have changed since: they held 899.00 then and hold 900.00 now.',
    'The bank lines up to that day have changed since.',
  ]);
  assert.ok(moved.record.asked);
  const added = reconciliationView({ ...settled, reconciled: { ...kept, changed: { books: nzd('89900'), lines: false } } });
  assert.deepEqual(added.reconciled!.changed, ['Entries up to that day have been added since. The books still hold 899.00.']);
});
