import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Owed, OwedDocument, OwedSide } from '../../../../../libs/api/src/routes.ts';
import { customerStatementView } from './customer-statement-view.ts';
import { unsettledNotes } from './report-texts.ts';

const money = (amount: string, currency = 'NZD') => ({ amount, currency });
const document = (number: string, more: Partial<OwedDocument> = {}): OwedDocument => ({
  id: number, number, date: '2026-03-01', dueDate: '2026-03-20', age: 'to30', currency: 'NZD', decimals: 2,
  total: money('10000'), paid: money('0'), owing: money('10000'), notBooked: money('0'), ...more,
});
const side = (documents: OwedDocument[], more: Partial<OwedSide> = {}): OwedSide => ({
  code: '1200', contacts: [{ name: 'Kowhai Cafe', documents }], totals: [], control: [], ...more,
});
const report = (receivable: OwedSide, more: Partial<Owed> = {}): Owed => ({
  date: '2026-03-31', currency: 'NZD', oneMoment: true, final: false, receivable,
  payable: { code: '2000', contacts: [], totals: [], control: [] }, unsettled: { count: 0, postings: [] }, closedThrough: null, ...more,
});

test('one customer, each currency by itself, with what is overdue', () => {
  const view = customerStatementView(
    report(side([
      document('INV-1', { total: money('11500'), paid: money('1500') }),
      document('INV-2', { age: 'notDue', dueDate: '2026-04-20', owing: money('2550'), total: money('2550') }),
      document('INV-3', { dueDate: null, owing: money('100'), total: money('100') }),
      document('INV-4', { currency: 'AUD', age: 'notDue', total: money('700', 'AUD'), owing: money('700', 'AUD'), paid: money('0', 'AUD'), notBooked: money('0', 'AUD') }),
    ])),
    'Kowhai Cafe',
  );
  assert.deepEqual(view.tables.map((table) => [table.currency, table.owing, table.overdue]), [
    ['AUD', '7.00', ''],
    ['NZD', '126.50', 'Of this, 100.00 NZD is overdue.'],
  ]);
  assert.deepEqual(view.tables[1]!.rows.map((row) => [row.number, row.dated, row.due, row.late, row.part, row.owing]), [
    ['Invoice INV-1', '1 Mar 2026', '20 Mar 2026', 'Overdue', '15.00 of 115.00 paid', '100.00'],
    ['Invoice INV-2', '1 Mar 2026', '20 Apr 2026', '', '', '25.50'],
    ['Invoice INV-3', '1 Mar 2026', '', '', '', '1.00'],
  ]);
  assert.deepEqual([view.reasons, view.nothing], [[], '']);
});

test('no statement is made while an invoice is in doubt', () => {
  const view = customerStatementView(
    report(side(
      [
        document('INV-1', { voidRefused: true }),
        document('INV-2', { unheld: true }),
        document('INV-3', { notBooked: money('500') }),
        document('INV-4'),
      ],
      { notInBooks: [{ id: '5', number: 'INV-5', party: 'Kowhai Cafe', decimals: 2, total: money('900') }, { id: '6', number: 'INV-6', party: 'Another', decimals: 2, total: money('900') }] },
    )),
    'Kowhai Cafe',
  );
  assert.deepEqual(view.reasons, [
    'Invoice INV-1 is voided, but the books did not take that.',
    'Invoice INV-2 is not in the books.',
    'Invoice INV-3 has a payment that is not in the books.',
    'Invoice INV-5 is not in the books.',
  ]);
  assert.deepEqual([view.tables, view.nothing], [[], '']);
});

test('a total that differs from the books is said, only for a currency on this statement', () => {
  const control = (currency: string, difference: string) =>
    ({ currency, decimals: 2, ledger: money('0', currency), documents: money('0', currency), difference: money(difference, currency) });
  const found = (...controls: ReturnType<typeof control>[]) => customerStatementView(report(side([document('INV-1')], { control: controls })), 'Kowhai Cafe');
  assert.equal(found(control('NZD', '0'), control('AUD', '500')).check, '');
  const differing = found(control('NZD', '-500'));
  assert.equal(differing.check, 'What all customers owe in NZD does not match the books. See why on Owed by age before you send this.');
  assert.equal(differing.tables.length, 1);
});

test('a name with nothing open is said so, and neither a refused booking nor a read that moved makes one', () => {
  const none = customerStatementView(report(side([document('INV-1')])), 'Tui Motors');
  assert.equal(none.nothing, 'No open invoice is listed under Tui Motors at this day.');
  assert.deepEqual([none.tables, none.reasons], [[], []]);
  assert.equal(customerStatementView(report(side([])), '').nothing, 'Choose a customer with Statement on Owed by age.');
  const unsettled = { count: 1, postings: [{ state: 'refused', date: '2026-03-02' }] } as Owed['unsettled'];
  const refused = customerStatementView(report(side([document('INV-1')]), { unsettled }), 'Kowhai Cafe');
  assert.deepEqual([refused.tables, refused.reasons], [[], [unsettledNotes(unsettled, 'the books').refused]]);
  const moved = customerStatementView(report(side([document('INV-1')]), { oneMoment: false }), 'Kowhai Cafe');
  assert.deepEqual([moved.tables, moved.reasons], [[], ['Bookings were made while this was read. Press Show to read it again.']]);
});
