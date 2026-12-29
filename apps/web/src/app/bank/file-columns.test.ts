import assert from 'node:assert/strict';
import { test } from 'node:test';
import { columnsAt, fileRows, headingAt, headingRows, headings, isUtf8, rowsRead, signsMixed, unreadFile } from './file-columns.ts';
import { dateFormatOf } from '../../../../../libs/api/src/bank-text.ts';
import { mappingOf } from './accounts-texts.ts';

const bytes = (text: string) => new TextEncoder().encode(text);
const exported = 'Account,Everyday\r\n,,,\r\n\r\nDate,Payee, Memo,Amount\r\n12/03/2026,"Kowhai, Cafe",x,10.00\r\n';

test('the heading row is found under the rows above it, counted as the server counts them', () => {
  const rows = fileRows(bytes(exported))!;
  const at = headingAt(rows);
  assert.deepEqual([rows[at]!.skip, rows[at]!.cells, rows[at + 1]!.cells[1]], [3, ['Date', 'Payee', ' Memo', 'Amount'], 'Kowhai, Cafe']);
  assert.equal(headingAt(fileRows(bytes('Date,Amount\n2026-03-12,1\n'))!), 0);
});

test('date and amount are guessed, the way dates are written is read, and held choices stay', () => {
  const rows = fileRows(bytes('Posted date,Details,Amount NZD\n2026-03-12,Fee,-1\n'))!;
  assert.deepEqual(columnsAt(rows, 0, undefined), { skip: 0, date: { column: 'Posted date', format: 'YYYY-MM-DD' }, amount: 'Amount NZD', description: [] });
  const held = { skip: 0, date: { column: 'Gone', format: 'DD/MM/YYYY' as const }, amount: 'Details', description: ['Details', 'Gone'] };
  assert.deepEqual(columnsAt(rows, 0, held), { skip: 0, date: { column: 'Posted date', format: 'YYYY-MM-DD' }, amount: 'Details', description: ['Details'] });
});

test('a balance is never taken for the amount, and of two that fit neither is guessed unless one is named just so', () => {
  const amount = (heading: string) => columnsAt(fileRows(bytes(`Date,${heading}\n`))!, 0, undefined).amount;
  assert.deepEqual([amount('Balance amount,Amount'), amount('Amount in words,Amount'), amount('Amount (NZD),Balance'), amount('Balance Amount'), amount('Card type,Credit limit'), amount('Credit,Deposit,Debit')], ['Amount', 'Amount', 'Amount (NZD)', '', '', '']);
});

test('a heading row may have a hundred rows above it and no more', () => {
  const skips = headingRows(fileRows(bytes(`x\n${'\n'.repeat(100)}Date\n`))!).map(({ skip }) => skip);
  assert.deepEqual(skips, [0]);
  assert.deepEqual(headingRows(fileRows(bytes(`${'\n'.repeat(100)}Date\n`))!).map(({ skip }) => skip), [100]);
  assert.equal(fileRows(bytes(`${'\n'.repeat(101)}Date\n`)), null);
});

test('a bank line is never taken for the headings, so a file without them loses no line', () => {
  const rows = fileRows(bytes('12/03/2026,Fee,-1.00\n13/03/2026,Rent,-2.00\n'))!;
  assert.deepEqual([headings(rows[headingAt(rows)]!), columnsAt(rows, 0, undefined).amount], [[], '']);
  const under = fileRows(bytes('From,01/03/2026,x\nDate,Payee,Amount\n'))!;
  assert.equal(headingAt(under), 1);
});

test('a day-first date is read as one, and a date that is neither keeps what was held', () => {
  const format = (date: string, held?: 'YYYY-MM-DD') => {
    const rows = fileRows(bytes(`Date,Amount\n${date},1\n`))!;
    return columnsAt(rows, 0, held && { skip: 0, date: { column: 'Date', format: held }, amount: 'Amount', description: [] }).date.format;
  };
  assert.deepEqual([format('12/03/2026', 'YYYY-MM-DD'), format('12 Mar 2026', 'YYYY-MM-DD'), format('12 Mar 2026')], ['DD/MM/YYYY', 'YYYY-MM-DD', 'DD/MM/YYYY']);
  assert.equal(format('1/4/2026', 'YYYY-MM-DD'), 'DD/MM/YYYY');
});

test('a row of very many columns offers the first hundred', () => {
  const cells = Array.from({ length: 50000 }, (_, at) => `c${at}`);
  assert.equal(headings({ skip: 0, cells }).length, 100);
});

test('a heading the server could not find again is not offered', () => {
  assert.deepEqual(headings({ skip: 0, cells: ['Date', '', 'Ref', 'Ref', 'A\nB', ' Memo'] }), ['Date', ' Memo']);
});

test('what cannot be read as CSV in UTF-8 gives no rows', () => {
  assert.equal(fileRows(new Uint8Array([0xff, 0xfe, 0x41])), null);
  assert.deepEqual([isUtf8(new Uint8Array([0x43, 0x61, 0x66, 0xe9])), isUtf8(bytes('Café'))], [false, true]);
  assert.equal(fileRows(bytes('Date,"Amount\n1,2\n')), null);
  assert.equal(fileRows(bytes('')), null);
});

test('a heading picked from the file is sent as it is written there, a typed one trimmed', () => {
  const given = [['date', 'Date'], ['amount', ' Amount'], ['description', 'Payee\r\n Memo']] as const;
  const sent = (more: readonly (readonly [string, string])[]) => mappingOf(new Map<string, string>([...given, ...more]));
  assert.deepEqual(sent([['picked', 'yes']]), { skip: 0, date: { column: 'Date', format: 'DD/MM/YYYY' }, amount: ' Amount', description: ['Payee', ' Memo'] });
  assert.deepEqual(sent([]), { skip: 0, date: { column: 'Date', format: 'DD/MM/YYYY' }, amount: 'Amount', description: ['Payee', 'Memo'] });
});

test('a minus on some lines of money out and not on others is seen anywhere in the file', () => {
  const file = (last: string) => fileRows(bytes(`Date,Debit,Credit\n1/4/26,1.00,0.00\n1/4/26,2.00,\n1/4/26,3.00,\n1/4/26,4.00,\n1/4/26,5.00,\n1/4/26,,9.00\n${last}\n`))!;
  const mixed = file('1/4/26,-6.00,');
  const picked = columnsAt(mixed, 0, undefined);
  assert.equal(signsMixed(mixed, 0, picked), true);
  assert.equal(signsMixed(file('1/4/26,6.00,'), 0, picked), false);
  assert.deepEqual(rowsRead(mixed, 0, picked)[0]!.amount, '−1.00');
});

test('a minus far down a long file is seen', () => {
  const rows = fileRows(bytes(`Date,Debit,Credit\n${'1/4/26,1.00,\n'.repeat(300)}1/4/26,-6.00,\n`))!;
  assert.equal(signsMixed(rows, 0, columnsAt(rows, 0, undefined)), true);
});

test('money in and money out columns are guessed, and the first rows are shown as they will be read', () => {
  const rows = fileRows(bytes('Date,Payee,Debit,Credit,Balance\n1/4/26,A,12.50,,5\n2/04/2026,B,,40.00,45\n31/04/26,C,1,2,0\nx,D,,,0\n'))!;
  const picked = columnsAt(rows, 0, undefined);
  assert.deepEqual([picked.amount, picked.date.format], [{ in: 'Credit', out: 'Debit' }, 'DD/MM/YYYY']);
  assert.deepEqual(
    rowsRead(rows, 0, picked).map(({ day, amount }) => [day, amount]),
    [['1 Apr 2026', '−12.50'], ['2 Apr 2026', '+40.00'], ['Not a date', 'Both filled, refused'], ['Not a date', 'Neither filled, refused']],
  );
  const short = fileRows(bytes('Date,Amount\n1/4/26,"1,2"\n2/4/26,1.234\n3/4/26,"1,234.50"\n'))!;
  const guessed = columnsAt(short, 0, { skip: 0, date: { column: 'Date', format: 'YYYY-MM-DD' }, amount: 'Amount', description: [] });
  assert.equal(guessed.date.format, 'DD/MM/YYYY');
  assert.deepEqual(rowsRead(short, 0, guessed).map(({ amount }) => amount), ['Not an amount', 'Not an amount', '+1,234.50']);
  const yearFirst = fileRows(bytes('Date,Amount\n2026-04-01,-1.00\n1/4/26,1.00\n'))!;
  assert.deepEqual(rowsRead(yearFirst, 0, columnsAt(yearFirst, 0, undefined)).map(({ day }) => day), ['1 Apr 2026', 'Not a date']);
  assert.deepEqual(rowsRead(rows, 0, { ...picked, amount: 'Balance' }).map(({ amount }) => amount).slice(0, 1), ['+5']);
  assert.deepEqual(rowsRead(rows, 0, { ...picked, amount: { in: 'Credit', out: '' } }), []);
});

test('the order of a date is taken from the file only where the file shows it', () => {
  assert.equal(dateFormatOf(['2026/04/01', '2026.4.2']), 'YYYY-MM-DD');
  assert.equal(dateFormatOf(['01-02-2026', '02-13-2026']), 'MM/DD/YYYY');
  assert.equal(dateFormatOf(['01.02.2026', '13.02.2026'], 'MM/DD/YYYY'), 'DD/MM/YYYY');
  assert.equal(dateFormatOf(['01/02/2026'], 'MM/DD/YYYY'), 'MM/DD/YYYY');
  assert.equal(dateFormatOf(['01/02/26']), 'DD/MM/YYYY');
  assert.equal(dateFormatOf(['no date'], 'YYYY-MM-DD'), 'YYYY-MM-DD');
  assert.equal(dateFormatOf(['01/02/2026'], 'YYYY-MM-DD'), 'DD/MM/YYYY');
});

test('a file the chosen columns cannot read is named by its row, far down too', () => {
  const rows = fileRows(bytes(`Date,Amount\n${'2026/04/01,1.00\n'.repeat(20)}2026/04/01,x\n`))!;
  const picked = columnsAt(rows, 0, undefined);
  assert.equal(picked.date.format, 'YYYY-MM-DD');
  assert.match(unreadFile(rows, 0, picked)!, /^Row 22 of the file: the amount is not read/);
  assert.match(unreadFile(rows, 0, { ...picked, date: { column: 'Date', format: 'DD/MM/YYYY' } })!, /^Row 2 of the file: the date is not read/);
  assert.equal(unreadFile(fileRows(bytes('Date,Amount\n2026/04/01,1.00\n'))!, 0, picked), null);
});

test('a date with a month name is read, as the books read it', () => {
  const rows = fileRows(bytes('Date,Amount\n29 Dec 2026,1.00\n1-sept-2026,2.00\n'))!;
  const picked = columnsAt(rows, 0, { skip: 0, date: { column: 'Date', format: 'DD/MM/YYYY' }, amount: 'Amount', description: [] });
  assert.deepEqual(rowsRead(rows, 0, picked).map(({ day }) => day), ['29 Dec 2026', '1 Sep 2026']);
  assert.equal(unreadFile(rows, 0, picked), null);
});

test('a date before 1900 and money out signed two ways are refused, as the books refuse them', () => {
  const old = fileRows(bytes('Date,Amount\n1899-12-31,1.00\n'))!;
  assert.match(unreadFile(old, 0, columnsAt(old, 0, undefined))!, /the date is not read/);
  const mixed = fileRows(bytes('Date,In,Out\n2026-04-01,,1.00\n2026-04-02,,-2.00\n'))!;
  const picked = columnsAt(mixed, 0, { skip: 0, date: { column: 'Date', format: 'YYYY-MM-DD' }, amount: { in: 'In', out: 'Out' }, description: [] });
  assert.match(unreadFile(mixed, 0, picked)!, /^Money out has a minus/);
});
