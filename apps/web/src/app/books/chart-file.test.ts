import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileRows } from '../bank/file-columns.ts';
import { firstChoice, inTheirFile, isOurFile, leftOut, meaning, ourFile, readAccounts, typeWords, unfinished, unread } from './chart-file.ts';

const rows = (text: string) => fileRows(new TextEncoder().encode(text))!;
const theirs = rows('Chart of accounts,,\n\nAccount Code,Account Name,Account Type\n200,"Sales, ""retail""",Revenue\n090,Everyday,BANK\n600,Owed to us,Receivable\nTotal,,\n');

test('a file with our headings is sent as it is, another one is read by columns', () => {
  assert.equal(isOurFile(rows('code,name,type\n1,A,asset\n')), true);
  assert.equal(isOurFile(rows('\ncode,name,type\n1,A,asset\n')), false);
  assert.equal(isOurFile(theirs), false);
});

test('headings below a title are found, known types are filled in and an unknown one blocks', () => {
  const choice = firstChoice(theirs);
  assert.deepEqual([choice.at, choice.code, choice.name, choice.type], [1, 'Account Code', 'Account Name', 'Account Type']);
  assert.deepEqual(typeWords(theirs, choice), ['Revenue', 'BANK', 'Receivable', '']);
  assert.deepEqual(typeWords(theirs, choice).map((word) => meaning(word, choice)), ['income', '', '', '']);
  assert.equal(unfinished(theirs, choice), 'Say what each type in the file is.');
  assert.equal(unfinished(theirs, { ...choice, type: '' }), 'Choose a column of its own for the code, the name and the type.');
  assert.equal(unfinished(theirs, { ...choice, type: choice.name }), 'Choose a column of its own for the code, the name and the type.');
});

test('rows of a type left out are listed, and the rest is written as our file', async () => {
  const choice = { ...firstChoice(theirs), words: { BANK: 'asset', Receivable: 'asset', '': leftOut } };
  assert.equal(unfinished(theirs, choice), null);
  const { accounts, left } = readAccounts(theirs, choice);
  assert.deepEqual(left, [7]);
  assert.equal(await ourFile(accounts).text(), 'code,name,type\n"200","Sales, ""retail""","income"\n"090","Everyday","asset"\n"600","Owed to us","asset"\n');
  assert.deepEqual(inTheirFile({ code: 'bad_code', row: 3 }, accounts), { code: 'bad_code', row: 5 });
  assert.deepEqual(inTheirFile({ code: 'no_books' }, accounts), { code: 'no_books' });
  for (const row of [1, accounts.length + 2]) assert.deepEqual(inTheirFile({ code: 'bad_code', row }, accounts), { code: 'bad_code', row: undefined });
});

test('a chosen column is kept for the next file that has it, and a wrong type column is said', () => {
  const next = rows('Kind,Account Code,Account Name\nasset,1,A\n');
  const before = { ...firstChoice(theirs), type: 'Kind', words: { BANK: 'asset', '': leftOut } };
  assert.equal(firstChoice(next, before).type, 'Kind');
  assert.deepEqual(firstChoice(next, before).words, { BANK: 'asset' });
  const many = (count: number) => rows(`Code,Name,Type\n${Array.from({ length: count }, (_, number) => `${number},A,kind ${number}`).join('\n')}\n`);
  assert.equal(unfinished(many(30), firstChoice(many(30))), 'Say what each type in the file is.');
  assert.match(unfinished(many(31), firstChoice(many(31)))!, /31 different values/);
});

test('two headings that could be the code are not guessed between, and a bank type is asked', () => {
  const two = rows('Tax code,Report code,Name,Type\nA,1,Overdraft,Bank\n');
  assert.equal(firstChoice(two).code, '');
  assert.equal(meaning('Bank', firstChoice(two)), '');
});

test('a file that cannot be read whole is refused, and our own long file is left to the server', () => {
  const long = (heading: string) => rows(`${heading}\n${'1,A,asset\n'.repeat(6000)}`);
  assert.match(unread(null)!, /Nothing was sent/);
  assert.match(unread(long('Code,Name,Type'))!, /too many rows/);
  assert.equal(unread(long('code,name,type')), null);
  const tall = (count: number) => rows(`Code,Name,Type\n${'1,A,asset\n'.repeat(count - 1)}`);
  assert.equal(unread(tall(5000)), null);
  assert.match(unread(tall(5001))!, /too many rows/);
  assert.equal(unread(theirs), null);
});

test('one chart file holds up to 500 accounts', () => {
  const chart = (count: number) => rows(`Code,Name,Type\n${'1,A,asset\n'.repeat(count)}`);
  assert.equal(unfinished(chart(500), firstChoice(chart(500))), null);
  assert.match(unfinished(chart(501), firstChoice(chart(501)))!, /501 accounts/);
});

test('columns marked with a star are found by their names, and the file keeps its headings', () => {
  const marked = rows('*Code,Report Code,*Name,Reporting Name,*Type,*Tax Code\n1,A,Stock,Stock,Inventory,x\n2,B,Rent,Rent,Overhead,x\n3,C,Paid ahead,Paid ahead,Prepayment,x\n4,D,Wear,Wear,Depreciation,x\n');
  const choice = firstChoice(marked);
  assert.deepEqual([choice.code, choice.name, choice.type], ['*Code', '*Name', '*Type']);
  assert.deepEqual(typeWords(marked, choice).map((word) => meaning(word, choice)), ['asset', 'expense', 'asset', '']);
  assert.equal(firstChoice(rows('Code,*Code,Name,Type\n1,2,A,asset\n')).code, '');
});
