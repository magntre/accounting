import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Database } from '../database/database.ts';
import { owedCsv } from './export.ts';
import { ageOf, buildOwed, mostDocuments, owed, type Control, type Stored } from './owed.ts';
import type { Read, Reads } from './trial-balance.ts';
import { asTheLedger } from '../../test/ledger-refusals.ts';

const chart: Control[] = [
  { id: '1', code: '610', name: 'Receivable', type: 'asset', ledgerAccount: 'ar', role: 'receivable' },
  { id: '2', code: '800', name: 'Payable', type: 'liability', ledgerAccount: 'ap', role: 'payable' },
];

const document = (number: string, rest: Partial<Stored> = {}): Stored => ({
  id: number,
  kind: 'invoice',
  number,
  party: 'Aroha Ltd',
  date: '2028-01-20',
  dueDate: null,
  currency: 'NZD',
  total: '115000',
  paid: '0',
  notBooked: '0',
  ...rest,
});

const read = (...balances: [string, string, string, string?][]): Read => ({
  rows: balances.map(([account_id, debits, credits, currency = 'NZD']) => ({
    account_id,
    external_id: account_id,
    currency,
    debits,
    credits,
  })),
  oneMoment: true,
  final: false,
  lockedThrough: '',
});

test('the age of a document turns at 1, 31, 61 and 91 days past due, across 29 February', () => {
  const cases = [
    ['2028-04-01', 'notDue'],
    ['2028-03-31', 'notDue'],
    ['2028-03-30', 'to30'],
    ['2028-03-01', 'to30'],
    ['2028-02-29', 'to60'],
    ['2028-01-31', 'to60'],
    ['2028-01-30', 'to90'],
    ['2028-01-01', 'to90'],
    ['2027-12-31', 'over90'],
  ];
  assert.deepEqual(
    cases.map(([from]) => ageOf('2028-03-31', from)),
    cases.map(([, age]) => age),
  );
});

const stored = [
  document('B', { party: 'Tui Ltd', dueDate: '2028-04-15', total: '345000' }),
  document('A', { dueDate: '2028-02-20' }),
  document('C', { kind: 'bill', party: 'Kea Ltd', total: '23000', paid: '3000' }),
];

test('what is owed is by contact with its age, and ties to the control accounts', () => {
  const { receivable, payable } = buildOwed(stored, chart, read(['ar', '460000', '0'], ['ap', '1000', '21000']), '2028-03-31');
  assert.deepEqual(
    receivable.contacts.map(({ name, documents }) => [name, ...documents.map(({ number, age }) => `${number} ${age}`)]),
    [['Aroha Ltd', 'A to60'], ['Tui Ltd', 'B notDue']],
  );
  const [total] = receivable.totals;
  assert.deepEqual([total.notDue.amount, total.to60.amount, total.over90.amount, total.owing.amount], ['345000', '115000', '0', '460000']);
  assert.deepEqual(receivable.control.map(({ ledger, difference }) => [ledger.amount, difference.amount]), [['460000', '0']]);
  assert.equal(payable.contacts[0].documents[0].owing.amount, '20000');
  assert.equal(payable.contacts[0].documents[0].age, 'to90');
  assert.deepEqual(payable.control.map(({ ledger, difference }) => [ledger.amount, difference.amount]), [['20000', '0']]);
});

test('a document the books did not take is named apart and counted nowhere, a refused void is marked', () => {
  const { receivable, payable } = buildOwed([
    document('INV-9', { total: '0', refusedTotal: '34500' }),
    document('B-1', { kind: 'bill', total: '13800', voidRefused: true }),
  ], chart, read(['ap', '0', '13800']), '2028-03-31');
  assert.deepEqual([receivable.contacts, receivable.totals], [[], []]);
  assert.deepEqual(receivable.notInBooks, [{ id: 'INV-9', number: 'INV-9', party: 'Aroha Ltd', decimals: 2, total: { amount: '34500', currency: 'NZD' } }]);
  assert.deepEqual([payable.notInBooks, payable.contacts[0]!.documents[0]!.voidRefused, payable.control[0]!.difference.amount], [undefined, true, '0']);
  const paid = buildOwed([document('INV-9', { total: '0', paid: '5000', unheld: true, refusedTotal: '34500' })], chart, read(['ar', '0', '5000']), '2028-03-31').receivable;
  const [row] = paid.contacts[0]!.documents;
  assert.deepEqual([row!.owing.amount, row!.unheld, paid.control[0]!.difference.amount], ['-5000', true, '0']);
});

test('a difference from the control account is shown, also in a currency with no open document', () => {
  const found = buildOwed([stored[1]], chart, read(['ar', '120000', '0'], ['ar', '700', '0', 'USD']), '2028-03-31');
  assert.deepEqual(
    found.receivable.control.map(({ currency, ledger, documents, difference }) => [currency, ledger.amount, documents.amount, difference.amount]),
    [['NZD', '120000', '115000', '5000'], ['USD', '700', '0', '700']],
  );
});

test('what was booked after the date is listed on its side only', () => {
  const late = { account: 'a', role: 'payable', bank: false, code: '800', name: 'Payables', kind: 'bill', currency: 'NZD' };
  const rows = [{ ...late, date: '2028-03-25', bookedOn: '2028-04-01', debit: '-57500' }];
  const built = buildOwed([], chart, read(), '2028-03-31', rows);
  assert.deepEqual(built.payable.bookedLater?.totals, [{ amount: '57500', currency: 'NZD' }]);
  assert.equal('bookedLater' in built.receivable, false);
});

const answering = (opened: string | undefined, documents: Stored[], late: object[] = []) =>
  ({
    withTenant: async (_: string, work: (client: object) => unknown) =>
      work({
        query: async (text: string) => {
          if (text.startsWith('SELECT ledger_id')) return { rows: [{ ledgerId: 'ledger', currency: 'NZD' }] };
          if (text.startsWith('SELECT a.id AS account')) return { rows: late };
          if (text.startsWith('SELECT a.id')) return { rows: chart };
          if (text.includes('WHERE open')) return { rows: documents };
          if (text.startsWith('SELECT p.posting_date')) return { rows: opened ? [{ date: opened }] : [] };
          return { rows: [] };
        },
      }),
  }) as unknown as Database;

const ledger = asTheLedger({
  getTrialBalance: async () => ({ rows: [], final: false, locked_through: '' }),
}) as unknown as Reads;

test('the report reads what was booked later and puts it on its side', async () => {
  const late = { role: 'receivable', date: '2028-03-30', bookedOn: '2028-04-01', kind: 'invoice', currency: 'NZD', debit: '900' };
  const found = await owed(answering('2028-03-31', [], [late]), ledger, 't', '2028-03-31');
  assert.ok(!('refused' in found));
  assert.deepEqual(found.receivable.bookedLater?.totals, [{ amount: '900', currency: 'NZD' }]);
});

test('a date before the books start and a list too long to give are refused', async () => {
  const refusal = async (database: Database) => {
    const found = await owed(database, ledger, 't', '2028-03-31');
    return 'refused' in found ? found.refused[0].code : null;
  };
  assert.equal(await refusal(answering('2028-04-01', [])), 'before_opening');
  assert.equal(await refusal(answering('2028-03-31', [])), null);
  assert.equal(await refusal(answering(undefined, Array(mostDocuments + 1).fill(stored[0]))), 'too_large');
});

test('the CSV puts each amount under its age and ends a side with total, control account and difference', async () => {
  const csv = owedCsv({
    date: '2028-03-31',
    currency: 'NZD',
    oneMoment: true,
    final: true,
    ...buildOwed([document('=A', { dueDate: '2028-02-20', paid: '0', notBooked: '40000' })], chart, read(['ar', '115000', '0']), '2028-03-31'),
    unsettled: { count: 0, postings: [] },
    closedThrough: null,
  });
  assert.deepEqual(csv.trimEnd().split('\r\n').slice(1), [
    "owed to us,Aroha Ltd,'=A,2028-01-20,2028-02-20,NZD,,,1150.00,,,1150.00,400.00,",
    'owed to us,Total,,,,NZD,0.00,0.00,1150.00,0.00,0.00,1150.00,400.00,',
    'owed to us,Control account,,,,NZD,,,,,,1150.00,,',
    'owed to us,Difference,,,,NZD,,,,,,0.00,,',
  ]);
});
