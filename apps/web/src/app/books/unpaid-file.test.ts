import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileRows } from '../bank/file-columns.ts';
import { answered, picked, forKind, isOurItems, itemsAt, firstItems, itemsFile, itemsUnfinished, orderAsked, readItems, unread, unregistered } from './unpaid-file.ts';
import { amountRead, homeWritten, otherCurrency } from './opening-file.ts';

const rows = (text: string) => fileRows(new TextEncoder().encode(text))!;
const nzd = { currency: 'NZD', decimals: 2 };
const theirs = rows(
  'Aged receivables,,,,,\n\nInvoice Number,Customer,Invoice Date,Due Date,GST,Amount Due\n' +
    'INV-1,Example Customer,13/03/2026,20/04/2026,15.00,115.00\nINV-1,Example Customer,13/03/2026,20/04/2026,30.00,230.00\n' +
    'INV-2,"Sample, Ltd",04/03/2026,,0,"1,000.00"\nINV-3,Paid Co,05/03/2026,,0,0.00\nTotal,,,,,"1,345.00"\n',
);
const chosen = { ...firstItems(theirs), account: '200', code: 'standard_sale', codes: { '["Sample, Ltd","INV-2"]': 'zero_sale' } };

test('headings below a title are found, and lines of one invoice are kept together', () => {
  assert.equal(isOurItems(theirs), false);
  assert.equal(isOurItems(rows('kind,number,party,date,account,code,gross,tax,supply_info,due_date,currency,home_value\n')), true);
  assert.deepEqual(
    [chosen.at, chosen.number, chosen.party, chosen.date, chosen.due, chosen.gross, chosen.tax, chosen.totalColumn, chosen.totalText],
    [1, 'Invoice Number', 'Customer', 'Invoice Date', 'Due Date', 'Amount Due', 'GST', 'Invoice Number', 'Total'],
  );
  const { items, left, totals, sum, problem } = readItems(theirs, chosen, nzd);
  assert.deepEqual(items.map(({ number, date, gross, tax, code }) => [number, date, gross, tax, code]), [
    ['INV-1', '2026-03-13', 34500n, 4500n, 'standard_sale'],
    ['INV-2', '2026-03-04', 100000n, 0n, 'zero_sale'],
  ]);
  assert.deepEqual([left, totals, sum, problem], [[7], [8], 134500n, null]);
});

test('the file sent has one line for each of theirs, and keeps their row numbers', async () => {
  assert.equal(itemsUnfinished(theirs, chosen, nzd, true), null);
  const { file, rows: sent } = itemsFile(readItems(theirs, chosen, nzd).items, chosen, nzd);
  assert.deepEqual(sent, [{ row: 4 }, { row: 5 }, { row: 6 }]);
  assert.equal(
    await file.text(),
    'kind,number,party,date,account,code,gross,tax,supply_info,due_date\n' +
      '"invoice","INV-1","Example Customer","2026-03-13","200","standard_sale","115.00","15.00","","2026-04-20"\n' +
      '"invoice","INV-1","Example Customer","2026-03-13","200","standard_sale","230.00","30.00","","2026-04-20"\n' +
      '"invoice","INV-2","Sample, Ltd","2026-03-04","200","zero_sale","1000.00","","",""\n',
  );
});

test('dates that fit both orders are asked about, and never guessed', () => {
  assert.equal(orderAsked(theirs, chosen), undefined);
  const either = rows('Number,Customer,Date,Amount Due\n7,Example Customer,03/04/2026,10.00\n');
  const choice = { ...firstItems(either), account: '200', code: 'zero_sale' };
  assert.equal(orderAsked(either, choice), '03/04/2026');
  assert.match(itemsUnfinished(either, choice, nzd, true)!, /^Say how the dates are written/);
  assert.equal(readItems(either, { ...choice, order: 'MM/DD/YYYY' }, nzd).items[0]!.date, '2026-03-04');
  assert.equal(readItems(either, { ...choice, order: 'DD/MM/YYYY' }, nzd).items[0]!.date, '2026-04-03');
});

test('a bill with GST waits until each tax invoice is answered for', async () => {
  const bills = rows('Bill Number,Supplier,Date,GST,Amount Due\n31,Example Supplier,13/03/2026,15.00,115.00\n32,Example Supplier,13/03/2026,0,20.00\n');
  const choice = { ...forKind(firstItems(bills), 'bill'), account: '400', code: 'standard_purchase', codes: { '["Example Supplier","32"]': 'zero_purchase' } };
  assert.equal(itemsUnfinished(bills, choice, nzd, true), 'Say whether you hold the tax invoice for 31 (Example Supplier).');
  const given = answered(choice, ['["Example Supplier","31"]'], 'not_held');
  assert.equal(itemsUnfinished(bills, given, nzd, true), null);
  assert.deepEqual(answered(given, ['["Example Supplier","31"]'], '').held, {});
  assert.deepEqual((await itemsFile(readItems(bills, given, nzd).items, given, nzd).file.text()).split('\n').slice(1, 3), [
    '"bill","31","Example Supplier","2026-03-13","400","standard_purchase","115.00","15.00","not_held",""',
    '"bill","32","Example Supplier","2026-03-13","400","zero_purchase","20.00","","",""',
  ]);
});

test('without GST registration no code or GST is sent', async () => {
  const plain = unregistered(chosen);
  assert.equal(itemsUnfinished(theirs, plain, nzd, false), null);
  assert.match(await itemsFile(readItems(theirs, plain, nzd).items, plain, nzd).file.text(), /"200","","115\.00","",""/);
});

test('what cannot be read is said with its row', () => {
  const problem = (text: string) => {
    const file = rows(`Number,Customer,Date,Currency,Amount Due\n${text}\n`);
    return itemsUnfinished(file, { ...firstItems(file), account: '200', code: 'zero_sale' }, nzd, true);
  };
  assert.equal(problem('7,Example Customer,13/03/2026,USD,10.00'), 'Row 2: it is in USD, and these columns are read as NZD. Type that one by hand, or use a file with our headings.');
  assert.match(problem(',Example Customer,13/03/2026,,10.00')!, /^Row 2: it has an amount and no number\./);
  assert.match(problem('7,Example Customer,soon,,10.00')!, /^Row 2: the date cannot be read\./);
  assert.match(problem('7,Example Customer,13/03/2026,,ten')!, /^Row 2: the amount cannot be read\./);
  assert.match(problem('7,Example Customer,13/03/2026,,10.00\n7,Example Customer,14/03/2026,,10.00')!, /^Row 3: 7 \(Example Customer\) has another date/);
  assert.match(problem(',,,,0.00')!, /^No invoice or bill/);
  assert.match(unread(null)!, /could not be read/);
});

test('another heading row is read afresh, keeping what was chosen', () => {
  assert.equal(itemsAt(theirs, 1, chosen).account, '200');
  assert.equal(itemsAt(theirs, 0, chosen).number, '');
});

test('a changed column forgets only what was said about the old one', () => {
  const said = { ...chosen, order: 'DD/MM/YYYY' as const, held: { a: 'held' as const } };
  assert.deepEqual([picked(said, 'date', 'Due Date').order, picked(said, 'date', 'Due Date').codes], ['', said.codes]);
  assert.deepEqual([picked(said, 'number', 'Customer').codes, picked(said, 'number', 'Customer').held], [{}, {}]);
  assert.deepEqual(picked(said, 'gross', 'GST'), { ...said, gross: 'GST' });
});

test('an amount in another currency is not read as ours, a credit keeps its sign, and too many rows are said', async () => {
  const file = (heading: string, lines: string) => {
    const read = rows(`Number,Customer,Date,${heading}\n${lines}`);
    const choice = { ...firstItems(read), gross: heading, account: '200', code: 'zero_sale' };
    return { read, choice, said: itemsUnfinished(read, choice, nzd, true) };
  };
  for (const heading of ['Amount (US$)', 'Amount €', 'Amount USD']) assert.match(file(heading, '7,A,13/03/2026,1.00\n').said!, /is in /);
  assert.equal(file('Amount (NZ$)', '7,A,13/03/2026,1.00\n').said, null);
  const credit = file('Amount', 'CR-1,A,13/03/2026,-5.00\n');
  const { items, sum } = readItems(credit.read, credit.choice, nzd);
  assert.equal(sum, -500n);
  const sent = itemsFile(items, credit.choice, nzd);
  assert.match(await sent.file.text(), /"-5\.00"/);
  assert.deepEqual(sent.rows, [{ row: 2 }]);
  const onlyGst = rows('Number,Customer,Date,Amount,GST\n7,A,13/03/2026,0.00,15.00\n');
  assert.match(readItems(onlyGst, { ...firstItems(onlyGst), gross: 'Amount', tax: 'GST' }, nzd).problem!, /^Row 2: it has no amount/);
  assert.match(file('Amount', Array.from({ length: 1001 }, (_, at) => `${at},A,13/03/2026,1.00\n`).join('')).said!, /more than 1,000 rows/);
});

test('a total row that does not agree with the rows stops the file', () => {
  const file = (totals: string, said?: object) => {
    const read = rows(`Number,Customer,Date,Amount Due\n7,A,13/03/2026,10.00\n${totals}`);
    return readItems(read, { ...firstItems(read), ...said }, nzd).problem!;
  };
  assert.equal(file('Total,,,11.00\n'), 'The total row, row 3, says 11.00. The rows read add up to 10.00.');
  assert.match(file('Total,,,10.00\nTotal,,,10.00\n'), /^Rows 3, 4 all read as the total row/);
  assert.match(file('', { totalText: 'Sum' }), /^Choose the column that marks the total row/);
  assert.match(file('', { totalColumn: 'Number', totalText: 'Sum' }), /^No row starts with "Sum" in Number/);
});

test('a list too long to be read whole is refused, never cut short', () => {
  const tall = (count: number) => rows(`Number,Customer,Date,Amount Due\n${'7,A,13/03/2026,0.00\n'.repeat(count - 1)}`);
  assert.equal(unread(tall(5000)), null);
  assert.match(unread(tall(5001))!, /too many rows/);
});

test('an amount repeated on the rows of one invoice is asked about, never added up', () => {
  const file = rows('Number,Customer,Date,Amount Due,GST\n7,A,13/03/2026,115.00,15.00\n7,A,13/03/2026,115.00,15.00\n');
  assert.match(readItems(file, firstItems(file), nzd).problem!, /^Row 3: 7 \(A\) already has a row with this amount/);
});

test('a row with only a GST figure is refused, not dropped', () => {
  const file = rows('Number,Customer,Date,Amount Due,GST\n7,A,13/03/2026,115.00,15.00\n,,,,3.00\n');
  assert.match(readItems(file, firstItems(file), nzd).problem!, /^Row 3: it has no amount/);
});

test('any currency sign but the home dollar is foreign', () => {
  for (const sign of ['€', '£', '¥', '₹', '₩', 'US$', 'A$', 'R$', 'MX$', 'NT$', 'TW$', 'FJ$', 'EC$']) assert.ok(otherCurrency(`Amount ${sign}`, nzd), sign);
  for (const name of ['Amount $', 'NZ$', 'NZD$', 'Amount$', 'Dr$', 'GST$', 'Due$']) assert.equal(otherCurrency(name, nzd), undefined, name);
  const aud = { currency: 'AUD', decimals: 2 };
  for (const name of ['Amount $', 'A$', 'AU$', 'AUD$']) assert.equal(otherCurrency(name, aud), undefined, name);
  for (const sign of ['NZ$', 'US$', '€']) assert.equal(otherCurrency(`Amount ${sign}`, aud), sign);
});

test('a dollar sign is stripped only for books whose money is a dollar', () => {
  const read = (written: string, currency: string) => amountRead(written, { currency, decimals: 2 });
  assert.deepEqual(['$115.00', '-$15.00', '($5.00)'].map((written) => read(written, 'AUD')), [11500n, -1500n, -500n]);
  assert.equal(read('$115.00', 'EUR'), undefined);
  const home = ['AUD', 'A$', '$', 'NZD', 'NZ$'].map((written) => homeWritten(written, { currency: 'AUD', decimals: 2 }));
  assert.deepEqual(home, [true, true, true, false, false]);
});

test('the unpaid amount is chosen only from a heading that says it is unpaid', () => {
  const gross = (heading: string) => firstItems(rows(`Number,Customer,Date,${heading}\n7,A,13/03/2026,115.00\n`)).gross;
  for (const heading of ['Amount Due', 'Balance', 'Outstanding (inc GST)', 'Still owing', 'Unpaid amount']) assert.equal(gross(heading), heading, heading);
  for (const heading of ['Total', 'Amount', 'Invoice total', 'GST Due', 'Due Date', 'Overdue days', 'Balance excl GST', 'Total GST Due', 'Balance ex. tax', 'Net balance', 'Days due', 'Due']) assert.equal(gross(heading), '', heading);
  const both = firstItems(rows('Number,Customer,Date,Due,Balance\n7,A,13/03/2026,20/04/2026,115.00\n'));
  assert.deepEqual([both.gross, both.due], ['Balance', 'Due']);
});

test('a credit among their rows stops the file with the way on, before anything else is asked', () => {
  const file = rows('Number,Customer,Date,Amount Due\n7,Example Customer,13/03/2026,10.00\n8,Example Ltd,13/03/2026,10.00\n8,Example Ltd,13/03/2026,-125.00\n');
  assert.match(itemsUnfinished(file, firstItems(file), nzd, true)!, /^Row 4 is a credit of 115\.00: Example Ltd paid too much/);
});
