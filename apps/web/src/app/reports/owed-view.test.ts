import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Owed, OwedDocument, OwedSide } from '../../../../../libs/api/src/routes.ts';
import { Api, ApiError } from '../api.ts';
import { listPage } from '../list-page.ts';
import { owedView, owedVisible } from './owed-view.ts';
import { reportProblem } from './report-texts.ts';
import { owed, owedExport } from './reports-api.ts';

const money = (amount: string, currency = 'NZD') => ({ amount, currency });
const document = (id: string, age: OwedDocument['age'], owing: string, more: Partial<OwedDocument> = {}): OwedDocument => ({
  id, number: id, date: '2026-03-01', dueDate: '2026-03-20', age, currency: 'NZD', decimals: 2,
  total: money(owing), paid: money('0'), owing: money(owing), notBooked: money('0'), ...more,
});
const totals = (owing: string, notBooked = '0') => ({
  currency: 'NZD', decimals: 2, notDue: money('10000'), to30: money('2500'), to60: money('0'), to90: money('0'), over90: money('0'), owing: money(owing), notBooked: money(notBooked),
});
const control = (ledger: string, documents: string, difference: string) => ({ currency: 'NZD', decimals: 2, ledger: money(ledger), documents: money(documents), difference: money(difference) });
const nothing: OwedSide = { code: '2000', contacts: [], totals: [], control: [] };
const receivable: OwedSide = {
  code: '1200',
  contacts: [{ name: 'Kowhai Cafe', documents: [document('INV-1', 'notDue', '10000'), document('INV-2', 'to30', '2500', { dueDate: null, total: money('4000'), paid: money('1500') })] }],
  totals: [totals('12500')],
  control: [control('12500', '12500', '0')],
};
const report: Owed = { date: '2026-03-31', currency: 'NZD', oneMoment: true, final: false, receivable, payable: nothing, unsettled: { count: 0, postings: [] }, closedThrough: null };

test('a long list shows 200 documents at a time, and all of them in print', () => {
  const rows = (count: number) => Array.from({ length: count }, (_, at) => at);
  const contacts = [{ name: 'A', documents: rows(150) }, { name: 'B', documents: rows(150) }, { name: 'C', documents: rows(1) }];
  const seen = (shown: number, printing: boolean) => {
    const visible = owedVisible(contacts, shown, printing);
    return [visible.contacts.map((contact) => [contact.name, contact.documents.length]), visible.more];
  };
  assert.deepEqual(seen(listPage, false), [[['A', 150], ['B', 50]], '200 of 301 shown. The totals count them all.']);
  assert.deepEqual(seen(listPage * 2, false), [[['A', 150], ['B', 150], ['C', 1]], '']);
  assert.deepEqual(seen(listPage, true), [[['A', 150], ['B', 150], ['C', 1]], '200 of 301 shown. The totals count them all.']);
  assert.equal(owedVisible([contacts[0]!, { name: 'B', documents: rows(50) }], listPage, false).more, '');
  assert.deepEqual(owedVisible(contacts.slice(0, 1), 150, false), { contacts: contacts.slice(0, 1), more: '' });
});

test('what the books did not take is named above the list, and a refused void says why it is counted', () => {
  const unheld = { id: 'u', number: 'INV-9', party: 'Kowhai Cafe', decimals: 2, total: money('34500') };
  const bill = document('B-1', 'notDue', '13800', { voidRefused: true });
  const [ours, theirs] = owedView({ ...report, receivable: { ...receivable, notInBooks: [unheld] }, payable: { ...receivable, contacts: [{ name: 'Matai Ltd', documents: [bill] }] } }).sides;
  assert.deepEqual(ours!.notCounted, [{ id: 'u', said: 'Invoice INV-9, Kowhai Cafe, 345.00 NZD: not in the books, so not counted here.' }]);
  assert.deepEqual(theirs!.notCounted, []);
  assert.match(JSON.stringify(theirs!.tables), /Voided, but the books did not take that, so it is still counted/);
  const paidFor = document('INV-9', 'notDue', '-5000', { unheld: true, total: money('0'), paid: money('5000') });
  const [sold] = owedView({ ...report, receivable: { ...receivable, contacts: [{ name: 'Kowhai Cafe', documents: [paidFor] }] } }).sides;
  assert.match(JSON.stringify(sold!.tables), /"part":"50\.00 paid","unbooked":"Not in the books, but what was paid against it is counted"/);
});

test('each contact is summed by age, and each document says how late it is', () => {
  const view = owedView(report);
  const shut = owedView({ ...report, closedThrough: '2026-09-30' });
  assert.ok(shut.title.endsWith('The books are closed through 30 Sep 2026. They can be opened again in Settings, Close the books.'), shut.title);
  assert.equal(shut.closed, '');
  assert.equal(owedView({ ...report, closedThrough: '2026-02-28' }).closed, 'The books are closed through 28 Feb 2026. They can be opened again in Settings, Close the books.');
  assert.equal(view.title, 'As at the end of 31 Mar 2026. These figures may still change.');
  const [ours, theirs] = view.sides;
  const [table] = ours!.tables;
  assert.deepEqual([table!.contacts[0]!.ages, table!.contacts[0]!.owing], [['100.00', '25.00', '', '', ''], '125.00']);
  assert.deepEqual(table!.contacts[0]!.documents.map((each) => [each.number, each.when, each.part, each.owing]), [
    ['Invoice INV-1', 'due 20 Mar 2026, not yet due', '', '100.00'],
    ['Invoice INV-2', 'no due date, so counted from its date, 1 Mar 2026: 1 to 30 days old', '15.00 of 40.00 paid', '25.00'],
  ]);
  assert.deepEqual([table!.totals, table!.matches, table!.differs], [{ ages: ['100.00', '25.00', '', '', ''], owing: '125.00' }, 'The NZD total matches account 1200 in the books.', '']);
  assert.equal(table!.account, undefined);
  assert.deepEqual([theirs!.heading, theirs!.nothing, theirs!.tables], ['You owe', 'You owe nothing at this day.', []]);
});

test('a difference from the books is shown, and a payment the ledger does not hold is said', () => {
  const view = owedView({ ...report, receivable: { ...receivable, totals: [totals('12500', '1500')], control: [control('11000', '12500', '-1500')] } });
  const [table] = view.sides[0]!.tables;
  assert.match(table!.differs, /account 1200 holds 110\.00 NZD and these documents come to 125\.00: a difference of −15\.00/);
  assert.equal(table!.account, '1200');
  assert.equal(table!.unbooked, 'Payments of 15.00 NZD are not in the books, so they are not taken off what is owed.');
  assert.equal(table!.matches, '');
});

test('each currency is summed apart, and a payment not in the books is said on its document', () => {
  const abroad = document('INV-3', 'notDue', '700', { currency: 'EUR', total: money('700', 'EUR'), paid: money('0', 'EUR'), owing: money('700', 'EUR'), notBooked: money('200', 'EUR') });
  const view = owedView({ ...report, receivable: { ...receivable, contacts: [{ name: 'Kowhai Cafe', documents: [...receivable.contacts[0]!.documents, abroad] }], totals: [totals('12500'), { ...totals('700'), currency: 'EUR' }] } });
  const [euro, home] = view.sides[0]!.tables;
  assert.deepEqual([euro!.contacts[0]!.owing, home!.contacts[0]!.owing], ['7.00', '125.00']);
  assert.equal(euro!.contacts[0]!.documents[0]!.unbooked, 'A payment of 2.00 is not in the books');
});

test('a document paid in full with a further payment not in the books is listed, and not as overdue', () => {
  const paid = document('INV-4', 'to30', '0', { total: money('4000'), paid: money('4000'), notBooked: money('4000') });
  const [table] = owedView({ ...report, receivable: { ...receivable, contacts: [{ name: 'Kowhai Cafe', documents: [paid] }] } }).sides[0]!.tables;
  const [only] = table!.contacts[0]!.documents;
  assert.deepEqual(
    [only!.when, only!.ages, only!.owing, only!.unbooked],
    ['due 20 Mar 2026', ['', '', '', '', ''], '0.00', 'A payment of 40.00 is not in the books'],
  );
});

test('a balance in the books with no open documents is still shown, as is a missing control account', () => {
  const held = owedView({ ...report, payable: { code: '2000', contacts: [], totals: [], control: [control('500', '0', '500')] } }).sides[1]!;
  assert.match(held.tables[0]!.differs, /difference of 5\.00/);
  assert.equal(held.tables[0]!.totals, undefined);
  assert.equal(held.tables[0]!.account, '2000');
  const unset = owedView({ ...report, receivable: { ...receivable, code: null, control: [control('0', '12500', '0')] } });
  assert.match(unset.sides[0]!.tables[0]!.unchecked, /not checked/);
});

test('a locked day, a change while reading and bookings not in the ledger are said, as is a list too long', () => {
  const view = owedView({ ...report, final: true, oneMoment: false, unsettled: { count: 2, postings: [{ key: 'a', state: 'refused' }, { key: 'b', state: 'pending' }] as Owed['unsettled']['postings'] } });
  assert.match(view.title, /Final: the ledger takes no more entries for this day/);
  assert.match(view.warnings[1]!, /Show it again/);
  assert.match(view.warnings[0]!, /1 booking refused by the ledger is not in the books/);
  assert.match(view.waiting, /1 more booking is still on the way to the ledger and not in the books yet/);
  assert.match(reportProblem(new ApiError(409, 'refused', '', [{ code: 'too_large' }])), /Choose an earlier date/);
});

test('the report is asked for its day, and one not as agreed is a bad answer', async () => {
  const paths: string[] = [];
  const read = (body: unknown) =>
    owed(new Api(async (path) => {
      paths.push(path);
      return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
    }), report.date);
  assert.deepEqual(await read(report), report);
  for (const bad of [{ receivable: { ...receivable, totals: [] } }, { date: '2026-03-30' }, { unsettled: undefined }, { receivable: { ...receivable, notInBooks: [{ id: 'u', number: 'INV-9', party: 'Kowhai Cafe', decimals: 2, total: '1' }] } }, { payable: { ...nothing, control: [{ ...control('0', '0', '0'), ledger: money('0', 'EUR') }] } }]) {
    await assert.rejects(() => read({ ...report, ...bad }), { code: 'bad_answer' });
  }
  assert.deepEqual([paths[0], owedExport(report.date)], ['/api/reports/owed?date=2026-03-31', '/api/reports/owed/export?date=2026-03-31']);
});
