import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BalanceSheet, Owed, ProfitAndLoss, TrialBalance } from '../../../../libs/api/src/routes.ts';
import { writeCsv } from '../csv.ts';
import { accountLinesCsv, generalLedgerCsv, owedCsv, profitAndLossCsv, balanceSheetCsv, trialBalanceCsv } from './export.ts';
import type { GeneralLedger, GeneralLedgerLine } from './general-ledger.ts';

const unsettled = { count: 0, postings: [] };
const held = (state: 'pending' | 'refused' | 'conflicted') => ({ key: 'k', date: '2026-01-31', state, refusal: null });
const money = (amount: string, currency = 'NZD') => ({ amount, currency });

test('a text cell that a sheet would run is made text, and a negative number stays one', () => {
  const written = writeCsv(['a', 'b'], [['=1+1', { number: '-5.00' }], ['-x', 'say "a, b"'], ['\tx', '@y']]);
  assert.equal(written, `a,b\r\n'=1+1,-5.00\r\n'-x,"say ""a, b"""\r\n'\tx,'@y\r\n`);
  assert.throws(() => writeCsv(['a'], [[{ number: '=1' }]]));
});

test('a trial balance is written with its amounts, its foreign rows and its warnings', () => {
  const account = { type: 'asset', ledgerKey: 'k', currency: 'NZD', debit: null, credit: null };
  const report = {
    oneMoment: false,
    final: false,
    unsettled: { count: 2, postings: [held('pending'), held('pending')] },
    closedThrough: null,
    totals: [{ currency: 'NZD', debits: money('110000'), credits: money('110000') }],
    accounts: [
      { ...account, code: '100', name: '+Bank', debit: money('110000') },
      { ...account, code: null, name: null, type: null, ledgerKey: 'wallet:1', currency: 'XYZ', credit: money('7', 'XYZ') },
    ],
  } as unknown as TrialBalance;
  const note = '2 postings up to this date are waiting to be booked in the ledger; not final: the ledger can still take entries for this period; accounts of the chart only, read one by one and not at one moment';
  assert.deepEqual(trialBalanceCsv(report).split('\r\n'), [
    'code,name,type,currency,debit,credit,note',
    `100,'+Bank,asset,NZD,1100.00,,"${note}"`,
    `,not ours: wallet:1,,XYZ,,7 minor units,"${note}"`,
    `,Total,,NZD,1100.00,1100.00,"${note}"`,
    '',
  ]);
});

const written: GeneralLedgerLine = {
  date: '2026-04-01',
  code: '100',
  name: 'Bank',
  entryId: 'e',
  key: 'a',
  description: '',
  contact: '',
  documents: [],
  note: '',
  side: 'SIDE_DEBIT',
  amount: '5',
  currency: 'NZD',
};

const ledgerFile = (changes: Partial<GeneralLedger>, ...chunks: GeneralLedgerLine[][]): GeneralLedger => ({
  to: '2026-04-30',
  homeCurrency: 'NZD',
  unsettled,
  final: true,
  closedThrough: null,
  balanced: true,
  chunks: async function* () {
    yield* chunks;
  },
  ...changes,
});

async function collected<T>(parts: AsyncIterable<T>): Promise<T[]> {
  const all: T[] = [];
  for await (const part of parts) all.push(part);
  return all;
}

const whole = async (parts: AsyncGenerator<string>) => (await collected(parts)).join('');

test('the account lines are written one chunk after another, under one header', async () => {
  const report = ledgerFile({}, [written], [{ ...written, key: 'b', side: 'SIDE_CREDIT' }]);
  assert.deepEqual((await whole(accountLinesCsv(report))).split('\r\n'), [
    'date,code,name,entry,entry id,currency,debit,credit,note,description,contact,line note',
    '2026-04-01,100,Bank,a,e,NZD,0.05,,,,,',
    '2026-04-01,100,Bank,b,e,NZD,,0.05,,,,',
    '',
  ]);
});

test('the description of a line is its bank text and what it paid, never run by a sheet', async () => {
  const documents = [{ id: 'd7', kind: 'bill', number: '7', party: 'Someone' }];
  const line = { ...written, description: '=1+1', documents, contact: '@Paid', note: '+more' };
  const [, row] = (await whole(accountLinesCsv(ledgerFile({}, [line])))).split('\r\n');
  assert.equal(row, "2026-04-01,100,Bank,a,e,NZD,0.05,,,'=1+1; bill 7 Someone,'@Paid,'+more");
  const bare = { ...line, documents: [{ ...documents[0]!, number: '' }] };
  assert.match(await whole(accountLinesCsv(ledgerFile({}, [bare]))), /; bill with no number Someone,/);
});

test('the month columns of a profit and loss end each row, under the range of the month', () => {
  const figure = { amount: money('12'), earlier: null, change: null, months: [money('5'), money('7')] };
  const months = [
    { from: '2027-04-01', to: '2027-04-30' },
    { from: '2027-05-01', to: '2027-05-31' },
  ];
  const figures = { grossProfit: figure, netProfit: figure, netProfitAfterTax: figure };
  const report: ProfitAndLoss = {
    ...figures,
    from: '2027-04-01',
    to: '2027-05-31',
    comparedWith: null,
    decimals: 2,
    months,
    currency: 'NZD',
    sections: [{ key: 'sales', ...figure, lines: [{ key: 's', name: 'Sales', box: null, ...figure, accounts: [{ code: '200', name: 'Fees', ...figure }] }] }],
    unconverted: [{ code: '210', name: 'Abroad', currency: 'AUD', decimals: 2, yearEarlier: false, debit: null, credit: { amount: '9', currency: 'AUD' } }],
    unsettled,
    closedThrough: null,
    uncoded: 0,
    final: true,
    oneMoment: true,
    changedWhileReading: false,
  };
  const [header, ...rows] = profitAndLossCsv(report).trimEnd().split('\r\n');
  const columns = header.split(',').length;
  for (const row of rows) assert.equal(row.replace('credit, not in the totals', 'held').split(',').length, columns, row);
  assert.ok(rows.some((row) => row.includes('Fees') && row.endsWith(',0.05,0.07')), rows.join());
  const gross = rows.find((row) => row.includes('Gross profit'));
  assert.ok(header.endsWith(',note,2027-04-01 to 2027-04-30,2027-05-01 to 2027-05-31'), header);
  assert.equal(gross, ',,,,Gross profit,NZD,0.12,,,,0.05,0.07');
});

test('the note tells a refused posting from a waiting one, and says when not all could be checked', () => {
  const noteOf = (count: number, ...states: Parameters<typeof held>[0][]) =>
    trialBalanceCsv({
      unsettled: { count, postings: states.map(held) },
      final: true,
      oneMoment: true,
      accounts: [],
      totals: [{ currency: 'NZD', decimals: 2, debits: { amount: '0', currency: 'NZD' }, credits: { amount: '0', currency: 'NZD' } }],
    } as unknown as TrialBalance).split('\r\n')[1].split(',').at(-1);
  assert.equal(noteOf(1, 'refused'), '1 posting up to this date was refused by the ledger');
  assert.equal(
    noteOf(3, 'conflicted', 'pending', 'refused'),
    '1 posting up to this date was refused by the ledger; 1 posting up to this date differs from what the ledger holds; 1 posting up to this date is waiting to be booked in the ledger',
  );
  assert.equal(noteOf(101, 'pending'), '101 postings up to this date are not booked in the ledger');
  assert.equal(
    noteOf(101, 'refused', 'refused'),
    '101 postings up to this date are not booked in the ledger; at least 2 postings up to this date were refused by the ledger',
  );
});

test('a report with nothing to list still says what it waits for, in the note column', async () => {
  const waiting = { unsettled: { count: 1, postings: [held('pending')] }, final: true, oneMoment: true };
  const note = '1 posting up to this date is waiting to be booked in the ledger';
  const trial = { ...waiting, accounts: [], totals: [] } as unknown as TrialBalance;
  assert.deepEqual(trialBalanceCsv(trial).split('\r\n'), ['code,name,type,currency,debit,credit,note', `,,,,,,${note}`, '']);
  assert.equal((await whole(accountLinesCsv(ledgerFile(waiting)))).split('\r\n')[1], `,,,,,,,,${note},,,`);
  const side = { contacts: [], totals: [], control: [] };
  const owed = { ...waiting, receivable: side, payable: side } as unknown as Owed;
  assert.equal(owedCsv(owed).split('\r\n')[1], `,,,,,,,,,,,,,${note}`);
  assert.match((await whole(generalLedgerCsv(ledgerFile(waiting)))).split('\r\n')[1]!, /^,{11}"1 posting up to this date is waiting/);
});

test('a final report with nothing to list and nothing waiting is the header alone', () => {
  const empty = { unsettled, final: true, oneMoment: true, accounts: [], totals: [] } as unknown as TrialBalance;
  assert.equal(trialBalanceCsv(empty), 'code,name,type,currency,debit,credit,note\r\n');
});

test('a closed statement still says what can move its figures', () => {
  const zero = { amount: { amount: '0', currency: 'NZD' }, earlier: null, change: null };
  const held = { code: '200', name: 'Abroad', currency: 'USD', yearEarlier: false, debit: { amount: '1', currency: 'USD' }, credit: null };
  const report = { date: '2026-03-31', currency: 'NZD', sections: [], difference: zero, unconverted: [held], converted: [], unsettled, final: false, closedThrough: '2026-09-30', oneMoment: true };
  assert.match(balanceSheetCsv(report as unknown as BalanceSheet), /not final: a rate can be added or corrected later; the books are closed through 2026-09-30/);
});

test('a report inside a close says so, after what it still waits for', () => {
  const report = { date: '2026-10-01', unsettled: { count: 1, postings: [held('refused')] }, final: false, closedThrough: '2026-09-30', oneMoment: true, accounts: [], totals: [] } as unknown as TrialBalance;
  assert.equal(
    trialBalanceCsv(report).split('\r\n')[1],
    ',,,,,,1 posting up to this date was refused by the ledger; not final: the ledger can still take entries for this period; the books are closed through 2026-09-30',
  );
  assert.equal(
    trialBalanceCsv({ ...report, date: '2026-03-31' }).split('\r\n')[1],
    ',,,,,,1 posting up to this date was refused by the ledger; the books are closed through 2026-09-30',
  );
});

test('an owed document with no due date says that its age is counted from its date', () => {
  const owing = { currency: 'NZD', date: '2026-07-01', age: 'to30', owing: money('100'), notBooked: money('0') };
  const documents = [{ ...owing, number: 'INV-1', dueDate: '2026-07-20' }, { ...owing, number: 'INV-2', dueDate: null }];
  const side = { contacts: [{ name: 'Example Ltd', documents }], totals: [], control: [] };
  const none = { contacts: [], totals: [], control: [] };
  const waiting = { count: 1, postings: [held('pending')] };
  const owed = { unsettled: waiting, final: true, oneMoment: true, receivable: side, payable: none } as unknown as Owed;
  const note = '1 posting up to this date is waiting to be booked in the ledger';
  const [, dated, undated] = owedCsv(owed).split('\r\n');
  assert.ok(dated!.endsWith(`,1.00,0.00,${note}`), dated);
  assert.ok(undated!.endsWith(`,1.00,0.00,"no due date, so its age is counted from its date; ${note}"`), undated);
  const unheld = { ...owed, receivable: { ...none, notInBooks: [{ id: 'u', number: 'INV-9', party: 'Example Ltd', decimals: 2, total: money('34500') }] } };
  assert.match(owedCsv(unheld as unknown as Owed).split('\r\n')[1]!, /^owed to us,Example Ltd,INV-9,,,NZD,,,,,,,,"not in the books, so not counted: 345\.00 NZD"$/);
});
