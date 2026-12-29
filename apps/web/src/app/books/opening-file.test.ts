import assert from 'node:assert/strict';
import { describe, test as it } from 'node:test';
import { fileRows } from '../bank/file-columns.ts';
import { farFrom, firstChoice, impliedRate, knownRate, rateWords, isOurFile, listed, otherNames, ourFile, readBalances, theirProblem, unfinished, unknownCodes, type Choice } from './opening-file.ts';

const money = { currency: 'NZD', decimals: 2 };
const accounts = ['1000', '2000', '4000'].map((code) => ({ code, name: `Account ${code}`, type: 'asset' }));
const rows = (...lines: string[]) => fileRows(new TextEncoder().encode(lines.join('\n') + '\n'))!;
const theirs = rows(
  'Trial balance',
  'As at 31 March',
  '*Code,Account,Debit,Credit',
  '1000,Bank,"$1,500.00",',
  '2000,Payables,,500.00',
  'S1,Sales,,"1,000.00"',
  '4100,Unused,0.00,-',
  ',Total,"1,500.00","1,500.00"',
);
const chosen = (change: Partial<Choice> = {}) => ({ ...firstChoice(theirs), accounts: { S1: '4000' }, ...change });
const said = (change: Partial<Choice>, file = theirs) => unfinished(file, chosen(change), accounts, money);

describe('a trial balance with its own headings', () => {
  it('takes our own two heading rows as they are', () => {
    assert.equal(isOurFile(rows('code,debit,credit', '1000,1,')), true);
    assert.equal(isOurFile(rows('code,debit,credit,currency,home_value', '1000,1,,,')), true);
    assert.equal(isOurFile(theirs), false);
  });

  it('finds the columns and the total row under the title rows', () => {
    const { code, sides, debit, credit, totalColumn, totalText } = firstChoice(theirs);
    assert.deepEqual([code, sides, debit, credit, totalColumn, totalText], ['*Code', true, 'Debit', 'Credit', 'Account', 'Total']);
  });

  it('leaves a column to the person when two headings could be it', () => {
    const { debit, credit } = firstChoice(rows('Code,Debit,YTD Debit,Credit', '1000,1,1,'));
    assert.deepEqual([debit, credit], ['', 'Credit']);
  });

  it('reads the balances, leaving out empty rows and the total', async () => {
    const read = readBalances(theirs, chosen(), accounts, money);
    assert.deepEqual(read.left, [7]);
    assert.deepEqual(read.totals, [8]);
    assert.equal(await ourFile(read.balances, money).text(), 'code,debit,credit\n"1000","1500.00",""\n"2000","","500.00"\n"4000","","1000.00"\n');
    assert.equal(said({}), null);
  });

  it('asks which account a code outside the chart is', () => {
    assert.deepEqual(unknownCodes(theirs, chosen(), accounts, money), ['S1']);
    assert.equal(said({ accounts: {} }), 'Choose an account for each code that is not in the chart.');
  });

  it('refuses a total row the rows do not add up to', () => {
    const short = rows('Code,Debit,Credit', '1000,10.00,', 'Total,11.00,');
    const amiss = 'The total row, row 3, says debits 11.00 and credits 0.00. The rows read add up to debits 10.00 and credits 0.00.';
    assert.equal(unfinished(short, firstChoice(short), accounts, money), amiss);
  });

  it('reads one signed column, where brackets or a minus are a credit', async () => {
    const signed = rows('Code,Balance', '1000,30.00', '2000,(10.00)', '4000,-20.00', 'Totals,0.00');
    const choice = firstChoice(signed);
    assert.equal(unfinished(signed, choice, accounts, money), null);
    const written = await ourFile(readBalances(signed, choice, accounts, money).balances, money).text();
    assert.equal(written, 'code,debit,credit\n"1000","30.00",""\n"2000","","10.00"\n"4000","","20.00"\n');
  });

  it('says which row has an amount that is not read, or no code', () => {
    const file = (line: string) => rows('Code,Debit,Credit', line);
    const read = (line: string) => unfinished(file(line), firstChoice(file(line)), accounts, money);
    assert.equal(read('1000,ten,'), 'Row 2: the amount cannot be read. Check the columns chosen.');
    assert.match(read(',10.00,')!, /^Row 2 has an amount and no account code\./);
  });

  it('refuses a total mark that fits no row or two', () => {
    assert.equal(said({ totalText: 'Sum' }), 'No row starts with "Sum" in Account.');
    assert.match(said({ totalColumn: '*Code', totalText: '' })!, /^Row 8 has an amount and no account code\./);
    const two = rows('Code,Name,Debit,Credit', '1000,Bank,1.00,', ',Total,1.00,', ',Total,1.00,');
    assert.equal(unfinished(two, firstChoice(two), accounts, money), 'Rows 3, 4 all read as the total row. Only one row may.');
  });

  it('refuses a minus in a debit or credit column', () => {
    const file = rows('Code,Debit,Credit', '1000,(10.00),');
    assert.match(unfinished(file, firstChoice(file), accounts, money)!, /^Row 2: a minus or brackets/);
  });

  it('refuses to take an account as the total row', () => {
    const file = rows('Code,Debit,Credit', '1000,100.00,', '2000,100.00,');
    const choice = { ...firstChoice(file), totalColumn: 'Code', totalText: '2' };
    assert.equal(unfinished(file, choice, accounts, money), 'Row 3 has the code of an account, so it cannot be the total row.');
  });

  it('refuses to take a code outside the chart as the total row', () => {
    const file = rows('Code,Debit,Credit', '1000,100.00,', '4100,100.00,');
    const choice = { ...firstChoice(file), totalColumn: 'Code', totalText: '4' };
    assert.match(unfinished(file, choice, accounts, money)!, /^Row 3 has the code of an account/);
  });

  it('does not read another currency as our own', () => {
    const file = (currency: string) => rows('Code,Currency code,Debit,Credit', `1000,${currency},100.00,`);
    const read = (currency: string) => unfinished(file(currency), firstChoice(file(currency)), accounts, money);
    assert.match(read('usd')!, /^Row 2 is in USD, and it goes to 1000, which is not a USD bank account/);
    assert.match(read('US$')!, /^Row 2 is in US\$/);
    assert.equal(read('NZD'), null);
    assert.equal(read('NZ$'), null);
    assert.equal(read(''), null);
    for (const heading of ['Curr', 'Cur.', 'CCY', 'Denomination']) {
      const named = rows(`Code,${heading},Debit,Credit`, '1000,USD,100.00,');
      assert.match(unfinished(named, firstChoice(named), accounts, money)!, /^Row 2 is in USD/);
    }
  });

  it('does not read a column headed with another currency', () => {
    const file = (heading: string) => rows(`Code,${heading},Credit`, '1000,100.00,');
    const read = (heading: string) => unfinished(file(heading), firstChoice(file(heading)), accounts, money);
    assert.match(read('Debit (USD)')!, /^The column Debit \(USD\) is in USD/);
    assert.equal(read('Debit (NZD)'), null);
    assert.equal(read('YTD Debit'), null);
  });

  it('does not read one column of amounts marked Dr or Cr beside them', () => {
    const file = rows('Code,Amount,Dr/Cr', '1000,100.00,Dr', '1000,100.00,Cr');
    assert.match(unfinished(file, firstChoice(file), accounts, money)!, /^Row 2 says Dr or Cr/);
  });

  it('keeps the columns picked before when another file has the same headings', () => {
    const file = rows('Code,Debit,Credit,Other', '1000,1.00,,2.00');
    assert.equal(firstChoice(file, { ...firstChoice(file), debit: 'Other' }).debit, 'Other');
  });

  it('does not offer an account for a row that reads as a total', () => {
    const file = rows('Code,Debit,Credit', '1000,100.00,', 'Total NZD,100.00,');
    assert.match(unfinished(file, firstChoice(file), accounts, money)!, /^Row 3 looks like a total row/);
    assert.equal(firstChoice(rows('Code,Debit,Credit', 'Grand total:,1.00,')).totalText, 'Grand total:');
  });

  it('refuses columns that are not chosen, or one chosen twice', () => {
    const amiss = 'Choose a column of its own for the code, the debits and the credits.';
    assert.equal(said({ credit: '' }), amiss);
    assert.equal(said({ credit: 'Debit' }), amiss);
  });

  it('refuses a file with no amounts, or too many codes to match', () => {
    const empty = rows('Code,Debit,Credit', '1000,,', '2000,-,0.00');
    assert.equal(unfinished(empty, firstChoice(empty), accounts, money), 'No row has an amount, so there is nothing to check.');
    const many = rows('Code,Debit,Credit', ...Array.from({ length: 31 }, (_, at) => `S${at},1.00,`));
    assert.match(unfinished(many, firstChoice(many), accounts, money)!, /^31 codes in the file are not in the chart/);
  });

  it('reads a currency with no decimals exactly, however large', async () => {
    const whole = { currency: 'JPY', decimals: 0 };
    const file = rows('Code,Debit,Credit', '1000,"9,007,199,254,740,993",');
    const written = await ourFile(readBalances(file, firstChoice(file), accounts, whole).balances, whole).text();
    assert.equal(written, 'code,debit,credit\n"1000","9007199254740993",""\n');
    const part = rows('Code,Debit,Credit', '1000,1.5,');
    assert.match(unfinished(part, firstChoice(part), accounts, whole)!, /^Row 2: the amount cannot be read/);
  });

  it('lists a code both charts have under another name, and takes the account chosen', () => {
    const file = rows('Code,Account name,Debit,Credit', '1000,account-1000!,10.00,', '4000,Consulting,,10.00');
    const read = readBalances(file, firstChoice(file), accounts, money);
    assert.deepEqual(otherNames(read.entries, accounts).map(({ theirs, name }) => [theirs, name]), [['4000', 'Consulting']]);
    const moved = { ...firstChoice(file), accounts: { '4000': '2000' } };
    assert.deepEqual(readBalances(file, moved, accounts, money).balances.map(({ code }) => code), ['1000', '2000']);
    assert.equal(unfinished(file, { ...moved, accounts: { '4000': '' } }, accounts, money), 'Choose an account for each row.');
  });

  it('adds two old accounts that go to one of ours, and names both rows in a refusal', () => {
    const file = rows('Code,Debit,Credit', '1000,100.00,', 'S1,,30.00', '2000,,70.00');
    const read = readBalances(file, { ...firstChoice(file), accounts: { S1: '1000' } }, accounts, money);
    assert.deepEqual(read.balances.map(({ rows: from, code, debit, credit }) => [from, code, debit, credit]), [
      [[2, 3], '1000', 7000n, 0n],
      [[4], '2000', 0n, 7000n],
    ]);
    assert.match(theirProblem({ code: 'unknown_account', row: 2 }, read.balances), /^Rows 2 and 3: /);
    assert.equal(listed([5, 6, 9]), '5, 6 and 9');
  });

  it('leaves a code that is in the file twice for the server to refuse', () => {
    const file = rows('Code,Debit,Credit', '1000,100.00,', '1000,5.00,');
    assert.equal(readBalances(file, firstChoice(file), accounts, money).balances.length, 2);
  });

  it('names a refusal by the row in their file', () => {
    const sent = readBalances(theirs, chosen(), accounts, money).balances;
    assert.match(theirProblem({ code: 'currency', row: 3 }, sent), /^Row 5: this account holds money in another currency, and the page did not ask how much\. Reload the page/);
    assert.match(theirProblem({ code: 'unknown_account', row: 2 }, sent), /^Row 4/);
  });
});

describe('an old account that holds another currency', () => {
  const foreign = new Map([['1000', 'USD']]);
  const file = (...lines: string[]) => rows('Code,Account,Debit,Credit', ...lines);
  const usd = file('1000,US dollars,"1,623.40",', '4000,Sales,,"1,623.40"');
  const holding = (held: string, table = usd) => ({ ...firstChoice(table), held: { 'USD 2': held } });
  const said = (table: ReturnType<typeof rows>, choice = firstChoice(table)) => unfinished(table, choice, accounts, money, foreign);

  it('is asked how much of it there was, and sends that beside what the file has it worth', async () => {
    assert.match(said(usd)!, /^Row 2: say how much USD was in it/);
    for (const held of ['0', '-5', '1.234', 'abc']) assert.match(said(usd, holding(held))!, /^Row 2: say how much USD/);
    assert.equal(said(usd, holding('1,000')), null);
    const { balances } = readBalances(usd, holding('1,000'), accounts, money, foreign);
    assert.equal(await ourFile(balances, money).text(), 'code,debit,credit,currency,home_value\n"1000","1000.00","","USD","1623.40"\n"4000","","1623.40","",""\n');
  });

  it('is not added without an amount of its own, or to one that says it holds our own money', () => {
    const two = file('1000,US dollars,100.00,', 'S1,Cash,50.00,');
    const choice = { ...firstChoice(two), accounts: { S1: '1000' }, held: { 'USD 2': '60' } };
    assert.match(said(two, choice)!, /^Row 3: say how much USD was in it, above zero\. If that old account did not hold USD/);
    const marked = rows('Code,Currency,Debit,Credit', '1000,USD,100.00,', 'S1,NZD,50.00,');
    const both = { ...firstChoice(marked), accounts: { S1: '1000' } };
    assert.match(said(marked, both)!, /^Rows 2 and 3 are not added together: row 3 is in NZD, and it goes to 1000, which holds USD/);
  });

  it('adds two in the same currency, each with its own amount', async () => {
    const two = file('1000,US dollars,100.00,', 'S1,More dollars,50.00,');
    const choice = { ...firstChoice(two), accounts: { S1: '1000' }, held: { 'USD 2': '60', 'USD 3': '30' } };
    assert.equal(said(two, choice), null);
    const { balances } = readBalances(two, choice, accounts, money, foreign);
    assert.equal(await ourFile(balances, money).text(), 'code,debit,credit,currency,home_value\n"1000","90.00","","USD","150.00"\n');
  });

  it('is not taken below zero', () => {
    assert.match(said(file('1000,Overdrawn,,100.00', '4000,Sales,100.00,'))!, /^Row 2: 1000 holds USD and the file has it in credit/);
  });

  it('does not add its debits to its credits, or take the sum below zero', () => {
    const both = file('1000,US dollars,100.00,', 'S1,Card,,150.00');
    const choice = { ...firstChoice(both), accounts: { S1: '1000' }, held: { 'USD 2': '60', 'USD 3': '90' } };
    assert.match(said(both, choice)!, /^Rows 2 and 3 go to 1000, which holds USD, as both debits and credits/);
    const owed = file('1000,US dollars,,100.00', 'S1,Card,,150.00');
    assert.match(said(owed, { ...choice, ...firstChoice(owed), accounts: { S1: '1000' } })!, /^Row 2: 1000 holds USD and the file has it in credit/);
  });

  it('gives the rate that follows, and knows one that is far from the stored rate', () => {
    const rate = impliedRate(162340n, 100000n, money);
    assert.equal(rateWords(rate), '1.6234');
    assert.equal(farFrom(rate, knownRate({ rate: '1.62', quote: 'home_per_foreign' })), false);
    assert.equal(farFrom(rate, knownRate({ rate: '1.40', quote: 'home_per_foreign' })), true);
    assert.equal(farFrom(rate, knownRate({ rate: '1.90', quote: 'home_per_foreign' })), true);
    assert.equal(farFrom(11000n, 10000n), false);
    assert.equal(farFrom(11001n, 10000n), true);
    assert.equal(farFrom(8999n, 10000n), true);
    assert.equal(rateWords(knownRate({ rate: '0.625', quote: 'foreign_per_home' })), '1.6000');
  });
});
