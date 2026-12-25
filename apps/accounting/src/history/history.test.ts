import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { balancesOf, yearEnding } from './import.ts';
import { judgeHistoryMapping, type Kind, type Mapping } from './mapping.ts';
import { fileBytes, readHistory } from './read.ts';
import { refusedAll } from '../refusal.ts';

const year = { currency: 'NZD', startsOn: '2026-04-01', endsOn: '2027-03-31' };
const accounts = { 'Old bank': '1000', 'Old sales': '4000', 'Old costs': '6000', 'Old earnings': '3000', 'Old other': '2000' };
const tbMapping = {
  skip: 2,
  account: 'Ledger name',
  debit: 'Money in',
  credit: 'Money out',
  total: { column: 'Ledger name', text: 'Grand total' },
  accounts,
};
const glMapping = {
  account: 'Ledger name',
  amount: 'Value',
  date: { column: 'On', format: 'DD/MM/YYYY' },
  description: ['Who', 'What'],
  reference: 'Ref',
  ignore: [{ column: 'On', text: 'Section' }],
  accounts,
};

const mapping = (given: object, kind: Kind) => judgeHistoryMapping(JSON.stringify(given), kind) as Mapping;
const codes = (result: object) => ('refused' in result ? (result.refused as { code: string }[]).map(({ code }) => code) : []);
const tb = (rows: string[], given: object = tbMapping) =>
  readHistory(Buffer.from(['A made-up business,,,', 'Balances,,,', 'Ledger name,Money in,Money out,USD', ...rows].join('\n')), mapping(given, 'tb'), year);
const gl = (rows: string[], given: object = glMapping) =>
  readHistory(Buffer.from(['On,Ledger name,Who,What,Ref,Value', ...rows].join('\n')), mapping(given, 'gl'), year);

const balances = [
  'Old bank,"10,000.00",,1.00',
  'Old sales,,"60,000.00",',
  'Old costs,"46,000.00",,',
  'Old earnings,"10,000.00",,',
  'Old other,,"6,000.00",',
  'Grand total,"66,000.00","66,000.00",',
];

test('a trial balance is read, with the total row left out and the unread column named', () => {
  const read = tb(balances);
  assert.ok('rows' in read);
  assert.equal(read.debit, 6600000n);
  assert.equal(read.credit, 6600000n);
  assert.equal(read.rows.length, 5);
  assert.deepEqual(read.unused, ['USD']);
  assert.deepEqual(read.skipped, [{ row: 9, reason: 'total' }]);
});

test('a total row that disagrees, is missing or comes twice refuses the file', () => {
  assert.deepEqual(codes(tb(balances.slice(1))), ['total_differs']);
  assert.deepEqual(codes(tb(balances.slice(0, -1))), ['total_row']);
  assert.deepEqual(codes(tb([...balances, balances.at(-1)!])), ['total_row']);
});

test('a total row is the sum of each column, with a negative amount left in its column', () => {
  const read = tb(['Old bank,100.00,,', 'Old sales,-20.00,,', 'Old other,,80.00,', 'Grand total,80.00,80.00,']);
  assert.ok('rows' in read, JSON.stringify(codes(read)));
  assert.equal(read.debit, 10000n);
  assert.equal(read.credit, 10000n);
});

test('a signed trial balance has a total row that is the net of its rows', () => {
  const signed = { account: 'Ledger name', amount: 'Value', total: { column: 'Ledger name', text: 'Grand total' }, accounts };
  const read = (total: string) =>
    readHistory(Buffer.from(`Ledger name,Value\nOld bank,10.00\nOld sales,-4.00\nGrand total,${total}`), mapping(signed, 'tb'), year);
  assert.ok('rows' in read('6.00'));
  assert.deepEqual(codes(read('4.00')), ['total_differs']);
});

test('amounts that add up past what can be stored are refused', () => {
  const rows = Array.from({ length: 9224 }, () => 'Old bank,"9,999,999,999,999.99",,');
  for (const file of [rows, rows.map((row) => row.replace('Old bank,', 'Old bank,,').slice(0, -1))]) {
    assert.deepEqual(codes(tb(file, { ...tbMapping, total: undefined })), ['too_large_total']);
  }
});

test('the largest total that can be stored is read exactly, and one cent more is refused', () => {
  const read = (last: string) =>
    tb([...Array<string>(9223).fill('Old bank,9999999999999.99,,'), `Old bank,${last},,`], { ...tbMapping, total: undefined });
  const largest = read('3720368547850.30');
  assert.ok('rows' in largest);
  assert.equal(largest.debit, 9_223_372_036_854_775_807n);
  assert.deepEqual(codes(read('3720368547850.31')), ['too_large_total']);
});

test('a ledger is read with signed amounts, section rows left out and text tidied', () => {
  const read = gl([
    'Section Old bank,,,,,',
    '01/05/2026,Old bank,A  customer,"for\tone\nthing",R1,"4,000.00"',
    '31/03/2027,Old costs,,rent,,-500.25',
    ',Old bank,opening,,,',
    '01/06/2026,Old bank,,nil,,0.00',
  ]);
  assert.ok('rows' in read);
  assert.deepEqual(read.rows, [
    { row: 3, date: '2026-05-01', account: 'Old bank', description: 'A customer for one thing', reference: 'R1', debit: 400000n, credit: 0n },
    { row: 4, date: '2027-03-31', account: 'Old costs', description: 'rent', reference: '', debit: 0n, credit: 50025n },
    { row: 6, date: '2026-06-01', account: 'Old bank', description: 'nil', reference: '', debit: 0n, credit: 0n },
  ]);
  assert.deepEqual(read.skipped, [{ row: 2, reason: 'ignored' }, { row: 5, reason: 'no_amount' }]);
});

test('a row that cannot be read refuses the file, naming the row', () => {
  for (const [row, code] of [
    ['2026-05-01,Old bank,,,,1.00', 'bad_date'],
    ['31/03/2026,Old bank,,,,1.00', 'outside_year'],
    ['01/04/2027,Old bank,,,,1.00', 'outside_year'],
    ['01/05/2026,,,,,1.00', 'no_account'],
    ['01/05/2026,Old bank,,,,(1.00)', 'bad_amount'],
    ['01/05/2026,Old bank,,,,1.005', 'bad_amount'],
    [`01/05/2026,Old bank,${'a'.repeat(501)},,,1.00`, 'long_text'],
    [`01/05/2026,Old bank,,,${'r'.repeat(101)},1.00`, 'long_text'],
  ]) {
    const result = gl([row]);
    assert.ok('refused' in result, row);
    assert.deepEqual(result.refused.map((problem) => [problem.code, problem.row]), [[code, 2]], row);
  }
  assert.deepEqual(codes(tb(['Old bank,1.00,1.00,', 'Grand total,1.00,1.00,'])), ['both_sides']);
  assert.deepEqual(codes(gl([])), ['no_rows']);
  const problem = { code: 'bad_date', message: 'a made-up problem' };
  const all = refusedAll(Array.from({ length: 200_000 }, () => problem));
  assert.deepEqual([all.refused.length, all.more], [20, 199_980]);
});

test('a mapping is judged before the file is read', () => {
  for (const given of [
    { ...tbMapping, amount: 'Value' },
    { ...tbMapping, credit: 'Money in' },
    { ...tbMapping, account: undefined },
    { ...tbMapping, skip: -1 },
    { ...tbMapping, date: glMapping.date },
    { ...tbMapping, total: { column: 'Ledger name' } },
    { ...tbMapping, accounts: { 'Old bank': 1000 } },
    { ...tbMapping, more: true },
  ]) {
    assert.deepEqual(codes(judgeHistoryMapping(JSON.stringify(given), 'tb')), ['bad_mapping'], JSON.stringify(given));
  }
  assert.deepEqual(codes(judgeHistoryMapping(JSON.stringify({ ...glMapping, date: { column: 'On', format: 'MM/DD/YYYY' } }), 'gl')), ['bad_mapping']);
  assert.deepEqual(codes(judgeHistoryMapping('{', 'tb')), ['bad_mapping']);
});

test('several old accounts that map to one are added into one balance', () => {
  const row = (account: string, debit: bigint, credit: bigint) => ({ row: 1, date: null, account, description: '', reference: '', debit, credit });
  const rows = [row('a', 500n, 0n), row('b', 0n, 800n), row('c', 100n, 0n)];
  assert.deepEqual(balancesOf(rows, (old) => (old === 'c' ? 'two' : 'one')), [
    { id: 'one', debit: 0n, credit: 300n },
    { id: 'two', debit: 100n, credit: 0n },
  ]);
});

test('a year ends on a balance date and starts the day after the one before', () => {
  const march = [{ startsOn: '1900-01-01', balanceMonth: 3 }];
  assert.deepEqual(yearEnding('2027-03-31', march), { startsOn: '2026-04-01' });
  for (const end of ['2027-03-30', '2027-04-30', '2027-02-29', 'March']) assert.equal(yearEnding(end, march), undefined, end);
  assert.equal(yearEnding('2027-03-31', []), undefined);
  const moved = [...march, { startsOn: '2026-04-01', balanceMonth: 6 }];
  assert.deepEqual(yearEnding('2026-06-30', moved), { startsOn: '2026-04-01' });
});

test('the database takes a file exactly as large as the command reads', () => {
  const sql = readFileSync(new URL('../../migrations/0042_history.sql', import.meta.url), 'utf8');
  assert.equal(Number(/octet_length\(bytes\) <= (\d+)/.exec(sql)![1]), fileBytes);
});
