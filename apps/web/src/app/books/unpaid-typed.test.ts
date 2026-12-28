import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countries } from '../../../../accounting/src/countries/countries.ts';
import { readCsv } from '../../../../accounting/src/csv.ts';
import { judgeItems, openItemsFile, type Context } from '../../../../accounting/src/documents/items.ts';
import { ApiError } from '../api.ts';
import { accountGroups, type LineText } from '../documents/repeat-draft.ts';
import { emptyItem, lineNumbers, started, typedChoices, typedAgain, typedFile, typedProblem, typedProblems, type TypedItem } from './unpaid-typed.ts';

const context: Context = {
  currency: 'NZD',
  openingDate: '2026-03-31',
  country: countries.find(({ code }) => code === 'NZ')!,
  accounts: [
    { id: 'sales', code: '200', role: null, bank: false },
    { id: 'costs', code: '400', role: null, bank: false },
  ],
  settingsAt: () => ({ registered: true, basis: 'payments', filingMonths: 6, cycleEndMonth: 3, balanceMonth: 3, rounding: 'per_line' }),
};
const typing = { registered: true, home: 'NZD', decimals: 2 };
const line = (key: number, rest: Partial<LineText>): LineText => ({ key, description: '', account: '', taxCode: '', amount: '', tax: null, ...rest });
const typed = (rest: Partial<TypedItem>): TypedItem => ({ ...emptyItem('invoice', 'NZD'), number: '7', party: 'Example "Big" Customer, Ltd', date: '2026-03-12', ...rest });

function judged(item: TypedItem) {
  const file = readCsv(Buffer.from(typedFile(item, typing)), openItemsFile);
  assert.ok('rows' in file, JSON.stringify(file));
  return judgeItems(file.rows, context);
}

test('a typed invoice passes the rules a file passes, with its lines, due date and awkward name', () => {
  const items = judged(
    typed({
      dueDate: '2026-04-20',
      lines: [
        line(1, { account: '200', taxCode: 'standard_sale', amount: '1,150', tax: '150.00' }),
        line(2, { account: '200', taxCode: 'zero_sale', amount: '100.5', tax: '9.99', supplyInfo: 'held' }),
        line(3, {}),
      ],
    }),
  );
  assert.ok(Array.isArray(items));
  const [{ party, dueDate, lines }] = items;
  assert.deepEqual([party, dueDate], ['Example "Big" Customer, Ltd', '2026-04-20']);
  assert.deepEqual(
    lines.map(({ net, tax, gross }) => [net, tax, gross]),
    [
      [100000n, 15000n, 115000n],
      [10050n, 0n, 10050n],
    ],
  );
});

test('a bill in another currency carries its worth and whether its tax invoice is held', () => {
  const items = judged(typed({ kind: 'bill', currency: 'USD', lines: [line(1, { account: '400', taxCode: 'outside', amount: '100', worth: '165', supplyInfo: 'held' })] }));
  assert.ok(Array.isArray(items));
  assert.deepEqual([items[0].currency, items[0].lines[0].home?.gross, items[0].lines[0].supplyInfo], ['USD', 16500n, null]);
  const home = judged(typed({ kind: 'bill', lines: [line(1, { account: '400', taxCode: 'standard_purchase', amount: '115', tax: '15', supplyInfo: 'not_held' })] }));
  assert.ok(Array.isArray(home));
  assert.equal(home[0].lines[0].supplyInfo, 'not_held');
});

test('what is wrong is said by the line it is typed on, without the columns of a file', () => {
  const item = typed({
    number: '',
    lines: [
      line(1, { account: '200', taxCode: 'zero_sale', amount: '10' }),
      line(2, {}),
      line(3, { amount: 'ten', taxCode: 'zero_sale' }),
      line(4, { taxCode: 'zero_sale', amount: '3' }),
      line(5, { account: '200', taxCode: 'standard_sale', amount: '115', tax: 'some' }),
    ],
  });
  const refused = judged(item);
  assert.ok('refused' in refused);
  const details = refused.refused.map((each) => ({ ...each }));
  const words = typedProblems(details, lineNumbers(item), item.date);
  assert.equal(words.filter((each) => each === 'Enter the invoice or bill number, at most 50 characters.').length, 1);
  assert.ok(words.includes('Line 3: Enter the amount, such as 1234.50.'), words.join());
  assert.ok(words.includes('Line 4: Choose an account.'), words.join());
  assert.ok(words.includes('Line 5: Enter the GST in it as an amount, such as 150.00.'), words.join());
  assert.deepEqual(typedProblems([{ code: 'account', row: 2, column: 'account' }], lineNumbers(typed({})), ''), ['Choose an account.']);
  const dated = (column: string, date: string) => typedProblems([{ code: 'bad_date', row: 2, column }], [], date)[0];
  assert.equal(dated('date', ''), 'Give the date.');
  assert.equal(dated('date', '2026-05-01'), 'Give a date that is not after the opening date.');
  assert.equal(dated('due_date', '2026-03-01'), 'Give a due date that is not before the date, or leave it empty.');
});

test('a refusal says nothing was done, and a lost save says to check again', () => {
  const rows = new ApiError(422, 'refused', '', [{ code: 'number', row: 2, column: 'number' }]);
  assert.equal(typedProblem('check', rows), 'Nothing was checked. Correct it and check it again.');
  assert.match(typedProblem('save', new ApiError(500, 'internal', '')), /^We could not tell whether it was saved\./);
});

test('only accounts without a special use, the one for sales and codes of its side are offered', () => {
  const account = (code: string, role: string | null) => ({ code, name: code, type: 'income', role });
  const code = (name: string, direction: 'sale' | 'purchase' | 'none') => ({ code: name, label: name, direction, supplyInfo: false, reasons: [] });
  const all = { registered: true, accounts: [account('200', null), account('201', 'sales'), account('610', 'receivable')], taxCodes: [code('s', 'sale'), code('p', 'purchase'), code('n', 'none')] };
  assert.deepEqual(typedChoices('invoice', all).accounts.map((each) => each.code), ['200', '201']);
  assert.deepEqual(typedChoices('invoice', all).taxCodes.map((each) => each.code), ['s', 'n']);
  assert.deepEqual(typedChoices('bill', all).taxCodes.map((each) => each.code), ['p', 'n']);
});

test('an invoice line offers income first, and a bill line costs and assets', () => {
  const accounts = [
    { code: '200', name: 'Sales', type: 'income', role: null },
    { code: '420', name: 'Office', type: 'expense', role: null },
  ];
  assert.deepEqual(accountGroups(accounts, true).map(({ label }) => label), ['Income', 'Other accounts']);
  assert.deepEqual(accountGroups(accounts).map(({ label }) => label), ['Costs and assets', 'Other accounts']);
});

test('an untouched form has nothing to lose', () => {
  assert.equal(started(emptyItem('invoice', 'NZD')), false);
  assert.equal(started({ ...emptyItem('bill', 'NZD'), lines: [line(1, { amount: '5' })] }), true);
});

test('a removed item fills the form with the figures it was saved with', () => {
  const nzd = (amount: string) => ({ amount, currency: 'NZD' });
  const usd = (amount: string) => ({ amount, currency: 'USD' });
  const removed = { kind: 'bill', number: '31', party: 'Example Supplier', date: '2026-03-12', dueDate: null } as const;
  const line = { account: '400', code: 'standard_purchase', supplyInfo: 'held', gross: usd('115000'), tax: usd('15000'), worth: nzd('189750') } as const;
  const bare = { account: '401', code: null, supplyInfo: null, gross: usd('-500'), tax: usd('0'), worth: nzd('-825') } as const;
  const item = typedAgain({ ...removed, lines: [line, bare] }, { home: 'NZD', decimals: 2 });
  assert.deepEqual([item.currency, item.dueDate, item.date], ['USD', '', '2026-03-12']);
  assert.deepEqual(
    item.lines.map(({ key, account, taxCode, amount, tax, supplyInfo, worth }) => [key, account, taxCode, amount, tax, supplyInfo, worth]),
    [
      [1, '400', 'standard_purchase', '1150.00', '150.00', 'held', '1897.50'],
      [2, '401', '', '-5.00', null, '', '-8.25'],
    ],
  );
});

test('a removed invoice comes back as an invoice, with its due date', () => {
  const money = { amount: '5000', currency: 'EUR' };
  const line = { account: '200', code: null, supplyInfo: null, gross: money, tax: { ...money, amount: '0' }, worth: null };
  const removed = { kind: 'invoice', number: '7', party: 'Example Customer', date: '2026-03-12', dueDate: '2026-04-20', lines: [line] } as const;
  const item = typedAgain({ ...removed, lines: [line] }, { home: 'NZD', decimals: 2 });
  assert.deepEqual([item.kind, item.dueDate, item.currency, item.lines[0]!.amount, item.lines[0]!.worth], ['invoice', '2026-04-20', 'EUR', '50.00', '']);
});
