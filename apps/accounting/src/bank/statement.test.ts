import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Mapping } from './mapping.ts';
import { positionIn, readStatement, signedAmount } from './statement.ts';

const mapping: Mapping = {
  skip: 0,
  date: { column: 'Date', format: 'DD/MM/YYYY' },
  amount: 'Amount',
  description: ['Payee', 'Reference'],
};
const options = { currency: 'NZD', firstDate: '2026-04-02', today: '2026-05-01', maxBytes: 4096 };
const heading = 'Date,Amount,Payee,Reference,Other';
const read = (rows: string[], map = mapping, top: string[] = []) =>
  readStatement(Buffer.from([...top, heading, ...rows].join('\r\n')), map, options);

test('an amount has a sign, thousands commas in their places and the decimals of the currency', () => {
  assert.deepEqual(
    ['-0.50', '+0.01', '1,234.00', ' 12 ', '-1,000,000.5', '0.00'].map((text) => signedAmount(text, 'NZD')),
    [-50n, 1n, 123400n, 1200n, -100000050n, 0n],
  );
  for (const text of ['1.005', '1,23.00', '12,34', '--1', '1-', '$5', '', '.5', '1.', '(1.00)', '10,000,000,000,000.00']) {
    assert.equal(signedAmount(text, 'NZD'), undefined, text);
  }
});

test('lines are read by column name, and zero amounts and early dates are counted and left out', () => {
  const result = read([
    '02/04/2026,-12.50,  Corner   shop ,ref 1,x',
    '01/04/2026,5.00,Before,,x',
    '03/04/2026,0.00,Nothing,,x',
    '01/05/2026,"1,150.00",Customer,,x',
  ]);
  assert.deepEqual(result, {
    lines: [
      { row: 2, date: '2026-04-02', amount: -1250n, description: 'Corner shop ref 1' },
      { row: 5, date: '2026-05-01', amount: 115000n, description: 'Customer' },
    ],
    zero: 1,
    early: 1,
  });
});

test('a day or a month may be written without its leading zero', () => {
  const result = readStatement(Buffer.from('Date,Amount,Payee,Reference\n2/4/2026,1.00,A,x\n12/4/2026,1.00,B,x'), mapping, options);
  assert.ok(!('refused' in result));
  assert.deepEqual(result.lines.map(({ date }) => date), ['2026-04-02', '2026-04-12']);
});

test('columns are found by name in any order, and a date may be written year first', () => {
  const written: Mapping = { ...mapping, date: { column: 'Date', format: 'YYYY-MM-DD' } };
  const file = 'Reference,Amount,Payee,Date\r\nref 1,-2.00,Shop,2026-04-10';
  assert.deepEqual(readStatement(Buffer.from(file), written, options), {
    lines: [{ row: 2, date: '2026-04-10', amount: -200n, description: 'Shop ref 1' }],
    zero: 0,
    early: 0,
  });
});

test('rows above the heading are skipped, and a row that is not a line is refused by row and column', () => {
  const skipped = read(['10/04/2026,1.00,A,,x'], { ...mapping, skip: 2 }, ['Title', '']);
  assert.ok(!('refused' in skipped));
  assert.equal(skipped.lines[0].row, 4);

  const wrong = read([
    '2026-04-10,1.00,A,,x',
    '31/04/2026,1.00,A,,x',
    '02/05/2026,1.00,A,,x',
    '10/04/2026,secret,A,,x',
    `10/04/2026,1.00,${'y'.repeat(501)},,x`,
  ]);
  assert.ok('refused' in wrong);
  assert.deepEqual(
    wrong.refused.map(({ row, column, code }) => `${row} ${column ?? '-'} ${code}`),
    [
      '2 Date bad_date',
      '3 Date bad_date',
      '4 Date future_date',
      '5 Amount bad_amount',
      '6 - long_description',
    ],
  );
  assert.ok(!JSON.stringify(wrong).includes('secret'));

  const footer = read(['10/04/2026,1.00,A,,x', 'Total:,1.00']);
  assert.ok('refused' in footer);
  assert.equal(footer.refused[0].code, 'field_count');
  const unnamed = read([], { ...mapping, amount: 'Sum' });
  assert.ok('refused' in unnamed);
  assert.equal(unnamed.refused[0].code, 'bad_header');
  const twice = readStatement(Buffer.from('Date,Amount,Amount,Payee,Reference'), mapping, options);
  assert.ok('refused' in twice);
  assert.equal(twice.refused[0].code, 'bad_header');
});

test('an amount over the largest is refused, saying what the largest is', () => {
  const result = read(['02/04/2026,"10,000,000,000,000.00",x,x,x']);
  assert.match(JSON.stringify(result), /at most 9999999999999\.99/);
});

test('a later line of a statement has a higher position, whichever way the statement runs', () => {
  const lines = (...days: number[]) =>
    days.map((day, index) => ({ row: index + 2, date: `2026-04-0${day}`, amount: 1n, description: '' }));
  const positions = (all: ReturnType<typeof lines>) => all.map(positionIn(all));
  assert.deepEqual(positions(lines(2, 3, 3)), [2, 3, 4]);
  assert.deepEqual(positions(lines(3, 3, 2)), [-2, -3, -4]);
  assert.deepEqual(positions(lines(3, 3)), [2, 3]);
});

const sides: Mapping = { ...mapping, amount: { in: 'In', out: 'Out' } };
const twoColumns = (rows: string[]) => readStatement(Buffer.from(['Date,In,Out,Payee,Reference', ...rows].join('\n')), sides, options);

test('money in and money out in two columns become signed amounts, and a year of two digits is 20yy', () => {
  const result = twoColumns(['10/04/26,"1,150.00",,A,x', '11/04/2026,, 12.50 ,B,x', '12/04/26,,3.00,C,x', '13/04/26,0.00,,D,x']);
  assert.ok(!('refused' in result));
  assert.deepEqual(result.lines.map(({ date, amount }) => [date, amount]), [['2026-04-10', 115000n], ['2026-04-11', -1250n], ['2026-04-12', -300n]]);
  assert.equal(result.zero, 1);
});

test('a zero beside an amount is an empty cell, and zeros alone are a line of nothing', () => {
  const result = twoColumns(['10/04/2026,1.00,0.00,A,x', '11/04/2026,0.00,2.00,B,x', '12/04/2026,0.00,-0.00,C,x', '13/04/2026,,0,D,x']);
  assert.ok(!('refused' in result));
  assert.deepEqual(result.lines.map(({ amount }) => amount), [100n, -200n]);
  assert.equal(result.zero, 2);
});

test('money out has a minus on every line or on none, else the smaller group is refused by row', () => {
  const only = twoColumns(['10/04/2026,,-3.00,A,x', '11/04/2026,1.00,,B,x']);
  assert.ok(!('refused' in only));
  assert.deepEqual(only.lines.map(({ amount }) => amount), [-300n, 100n]);
  const refusedRows = (rows: string[]) => {
    const result = twoColumns(rows);
    assert.ok('refused' in result);
    return result.refused.map(({ row, column, code }) => `${row} ${column} ${code}`);
  };
  assert.deepEqual(refusedRows(['10/04/2026,,3.00,A,x', '11/04/2026,,-4.00,B,x', '12/04/2026,,5.00,C,x']), ['3 Out mixed_minus']);
  assert.deepEqual(refusedRows(['10/04/2026,,-3.00,A,x', '11/04/2026,,4.00,B,x', '12/04/2026,,-5.00,C,x']), ['3 Out mixed_minus']);
  assert.deepEqual(refusedRows(['10/04/2026,,3.00,A,x', '11/04/2026,,-4.00,B,x']), ['3 Out mixed_minus']);
});

test('a row with both sides filled, neither, or a sign on money in is refused by its number', () => {
  const result = twoColumns(['10/04/2026,1.00,2.00,A,x', '10/04/2026,,,A,x', '10/04/2026,-1.00,,A,x', '10/04/2026,,x,A,x', '10/04/126,1.00,,A,x', '10/04/2026,1.00,-0.50,A,x', '10/04/2026,secret,,A,x']);
  assert.ok('refused' in result);
  assert.deepEqual(
    result.refused.map(({ row, column, code }) => `${row} ${column} ${code}`),
    ['2 Out both_amounts', '3 In neither_amount', '4 In signed_money_in', '5 Out bad_amount', '6 Date bad_date', '7 Out both_amounts', '8 In bad_amount'],
  );
});
