import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { countries } from '../countries/countries.ts';
import { readCsv } from '../csv.ts';
import { judgeItems, openingTotals, openItemsFile, totalsOf, type Context } from './items.ts';

const context: Context = {
  currency: 'NZD',
  openingDate: '2026-03-31',
  country: countries.find(({ code }) => code === 'NZ')!,
  accounts: [
    { id: 'sales', code: '200', role: null, bank: false },
    { id: 'costs', code: '400', role: null, bank: false },
    { id: 'bank', code: '100', role: null, bank: true },
    { id: 'owed', code: '610', role: 'receivable', bank: false },
    { id: 'billed', code: '201', role: 'sales', bank: false },
  ],
  settingsAt: (day) =>
    day < '2025-04-01'
      ? undefined
      : { registered: true, basis: 'payments', filingMonths: 6, cycleEndMonth: 3, balanceMonth: 3, rounding: 'per_line' },
};

const saying = (row: string) => `${row},${row.startsWith('bill,') && /standard_purchase,.+,-?[1-9\dx.]+$/.test(row) ? 'held' : ''}`;

function judged(...rows: string[]) {
  return asGiven(...rows.map(saying));
}

function asGiven(...rows: string[]) {
  return under(context, ...rows);
}

function under(given: Context, ...rows: string[]) {
  const file = readCsv(Buffer.from([openItemsFile.header.join(), ...rows].join('\n')), openItemsFile);
  assert.ok('rows' in file);
  return judgeItems(file.rows, given);
}

function codes(...rows: string[]) {
  const result = judged(...rows);
  assert.ok('refused' in result, rows.join());
  return result.refused.map(({ code }) => code);
}

test('rows with one kind, number and party are one document, which keeps its own tax', () => {
  const items = judged(
    'invoice,7,Someone,2026-03-01,200,standard_sale,"1,150.00",150.01',
    'invoice,7,Someone,2026-03-01,200,zero_sale,-50.00,',
    'bill,7,Someone,2026-02-01,400,standard_purchase,230.00,30.00',
  );
  assert.ok(!('refused' in items));
  assert.deepEqual(
    items.map(({ kind, lines }) => [kind, lines.map(({ net, tax, gross }) => [net, tax, gross])]),
    [
      ['invoice', [[99999n, 15001n, 115000n], [-5000n, 0n, -5000n]]],
      ['bill', [[20000n, 3000n, 23000n]]],
    ],
  );
  assert.deepEqual(totalsOf(items), { receivable: 110000n, payable: 23000n, taxPending: 12001n, foreign: [] });
});

test('a bill line with tax says whether its tax invoice is held, and nothing else does', () => {
  const taxed = (given: string) => asGiven(`bill,1,Someone,2026-03-01,400,standard_purchase,115.00,15.00,${given}`);
  for (const given of ['held', 'not_held']) {
    const items = taxed(given);
    assert.ok(!('refused' in items), given);
    assert.equal(items[0].lines[0].supplyInfo, given);
  }
  for (const given of ['', 'unknown', 'yes']) {
    const result = taxed(given);
    assert.ok('refused' in result, given);
    assert.deepEqual(result.refused.map(({ code, column }) => [code, column]), [['supply_info', 'supply_info']]);
  }
  const old = readCsv(Buffer.from(openItemsFile.header.slice(0, -1).join()), openItemsFile);
  assert.ok('refused' in old);
  assert.equal(old.refused[0].code, 'bad_header');
  for (const row of [
    'bill,1,Someone,2026-03-01,400,exempt,115.00,,held',
    'invoice,1,Someone,2026-03-01,200,standard_sale,115.00,15.00,held',
  ]) {
    const result = asGiven(row);
    assert.ok('refused' in result, row);
    assert.equal(result.refused[0].code, 'supply_info');
  }
});

test('on the invoice basis a bill is carried in only with its tax invoice held', () => {
  const invoiceBasis: Context = {
    ...context,
    settingsAt: (day) => {
      const settings = context.settingsAt(day);
      return settings && !('refused' in settings) ? { ...settings, basis: 'invoice' } : settings;
    },
  };
  const taxed = (given: string) => under(invoiceBasis, `bill,1,Someone,2026-03-01,400,standard_purchase,115.00,15.00,${given}`);
  const carried = taxed('held');
  assert.ok(!('refused' in carried));
  assert.equal(carried[0].lines[0].supplyInfo, 'held');
  const result = taxed('not_held');
  assert.ok('refused' in result);
  assert.deepEqual(result.refused.map(({ code, column }) => [code, column]), [['not-built', 'supply_info']]);
});

test('a document dated before registration has no code and no tax', () => {
  const items = judged('bill,1,Someone,2025-03-31,400,,115.00,');
  assert.ok(!('refused' in items));
  assert.equal(items[0].lines[0].code, null);
  assert.deepEqual(codes('bill,1,Someone,2025-03-31,400,standard_purchase,115.00,15.00'), ['not-registered']);
});

test('the tax of a line may differ a little from the figure of the rate', () => {
  for (const row of ['1150.00,151.00', '1150.00,149.00', '2.00,0.27']) {
    assert.ok(!('refused' in judged(`bill,1,Someone,2026-03-01,400,standard_purchase,${row}`)), row);
  }
  const credit = judged(
    'bill,1,Someone,2026-03-01,400,standard_purchase,230.00,30.00',
    'bill,1,Someone,2026-03-01,400,standard_purchase,-115.00,-15.00',
  );
  assert.ok(!('refused' in credit));
  for (const row of ['2.00,0.28', '11.50,1.53']) {
    assert.deepEqual(codes(`bill,1,Someone,2026-03-01,400,standard_purchase,${row}`), ['tax_above'], row);
  }
  assert.ok(!('refused' in judged(`bill,${'1'.repeat(50)},${'a'.repeat(200)},2026-03-01,400,exempt,1.00,`)));
});

test('the account for the sales of a billing system takes a row like any income account', () => {
  const items = judged(
    'invoice,1,Someone,2026-03-01,201,standard_sale,115.00,15.00',
    'bill,1,Someone,2026-03-01,201,standard_purchase,115.00,15.00',
  );
  assert.ok(!('refused' in items));
  assert.deepEqual(items.map(({ lines }) => lines[0].account), ['billed', 'billed']);
});

test('what does not fit is refused', () => {
  const bill = (account: string, code: string, gross: string, tax: string, date = '2026-03-01') =>
    codes(`bill,1,Someone,${date},${account},${code},${gross},${tax}`);
  assert.deepEqual(bill('100', 'exempt', '1.00', ''), ['account']);
  assert.deepEqual(bill('610', 'exempt', '1.00', ''), ['account']);
  assert.deepEqual(bill('999', 'exempt', '1.00', ''), ['account']);
  assert.deepEqual(bill('400', 'standard_sale', '1.00', ''), ['tax_code']);
  assert.deepEqual(bill('400', '', '1.00', ''), ['tax_code']);
  const unfit = judged('bill,1,Someone,2026-03-01,400,standard_sale,1.00,');
  assert.ok('refused' in unfit);
  assert.equal(unfit.refused[0]!.value, 'standard_purchase zero_purchase exempt outside import_tax');
  const sale = judged('invoice,1,Someone,2026-03-01,200,standard_purchase,1.00,');
  assert.ok('refused' in sale);
  assert.equal(sale.refused.find(({ code }) => code === 'tax_code')?.value, 'standard_sale zero_sale exempt outside');
  assert.deepEqual(bill('400', 'exempt', '1.00', '0.13'), ['tax_amount']);
  assert.deepEqual(bill('400', 'standard_purchase', '1.00', '-0.13'), ['tax_amount']);
  assert.deepEqual(bill('400', 'standard_purchase', '115.00', ''), ['tax_amount']);
  assert.deepEqual(bill('400', 'standard_purchase', '1150.00', '151.01'), ['tax_above']);
  assert.deepEqual(bill('400', 'standard_purchase', '100.00', '30.00'), ['tax_above']);
  assert.deepEqual(bill('400', 'standard_purchase', '-100.00', '-30.00'), ['tax_above', 'credit']);
  assert.deepEqual(bill('400', 'standard_purchase', '1150.00', '0.01'), ['tax_amount']);
  assert.deepEqual(bill('400', 'standard_purchase', '115.00', 'x'), ['bad_amount']);
  assert.deepEqual(bill('400', 'exempt', '1.001', ''), ['bad_amount']);
  assert.deepEqual(codes(`bill,${'1'.repeat(51)},${'a'.repeat(201)},2026-03-01,400,exempt,1.00,`), ['number', 'party']);
  assert.deepEqual(codes('bill,1,"a\tb",2026-03-01,400,exempt,1.00,'), ['party']);
  assert.deepEqual(bill('400', 'standard_purchase', '1.00', '1.01'), ['tax_above']);
  assert.deepEqual(bill('400', 'exempt', '-1.00', ''), ['credit']);
  assert.deepEqual(bill('400', 'exempt', '1.00', '', ''), ['bad_date']);
  assert.deepEqual(bill('400', 'standard_purchase', '115.00', '15.00', ''), ['bad_date']);
  assert.deepEqual(codes('bill,1,a,2026-03-01,400,exempt,1.00,', 'bill,1,a,2026-03-01,400,exempt,-1.00,'), ['total']);
  for (const rows of [
    ['bill,1,a,2026-03-01,400,exempt,1.00,,,,,', 'bill,1,a,2026-03-01,400,exempt,-100.00,,,,USD,-165.00'],
    ['bill,2,a,2026-03-01,400,exempt,100.00,,,,USD,10.00', 'bill,2,a,2026-03-01,400,exempt,-50.00,,,,USD,-100.00'],
  ]) {
    const result = abroad(...rows);
    assert.ok('refused' in result);
    const found = result.refused.map((each) => each.code);
    assert.ok(found.includes('total') && !found.includes('credit'), found.join());
  }
  const credit = abroad('bill,3,a,2026-03-01,400,exempt,-100.00,,,,USD,-165.00');
  assert.ok('refused' in credit);
  assert.deepEqual(credit.refused.map(({ code, value }) => [code, value]), [['credit', 'bill\t100.00 USD\ta']]);
  assert.deepEqual(bill('400', 'exempt', '0', ''), ['bad_amount']);
  assert.deepEqual(bill('400', 'exempt', '1.00', '', '2026-04-01'), ['bad_date']);
  assert.deepEqual(codes('credit,,,2026-03-01,400,exempt,1.00,'), ['kind', 'number', 'party']);
  assert.deepEqual(
    codes('bill,1,Someone,2026-03-01,400,exempt,1.00,', 'bill,1,Someone,2026-03-02,400,exempt,1.00,'),
    ['two_dates'],
  );
  assert.deepEqual(codes(), ['nothing']);
});

test('the due date column may be left out, and is one date per document from its own date on', () => {
  const read = (columns: string[], ...rows: string[]) => {
    const file = readCsv(Buffer.from([columns.join(), ...rows].join('\n')), openItemsFile);
    assert.ok('rows' in file);
    return judgeItems(file.rows, context);
  };
  const columns = [...openItemsFile.header, 'due_date'];
  const row = (due: string) => `invoice,1,Someone,2026-03-01,200,standard_sale,115.00,15.00,,${due}`;
  for (const [given, dueDate] of [['2026-03-01', '2026-03-01'], ['2027-01-01', '2027-01-01'], ['', null]] as const) {
    const items = read(columns, row(given));
    assert.ok(!('refused' in items), given);
    assert.equal(items[0].dueDate, dueDate);
  }
  const left = read(openItemsFile.header, row('').slice(0, -1));
  assert.ok(!('refused' in left));
  assert.equal(left[0].dueDate, null);
  for (const [rows, code] of [
    [[row('2026-02-28')], 'bad_date'],
    [[row('soon')], 'bad_date'],
    [[row('2026-04-01'), row('')], 'two_dates'],
  ] as const) {
    const result = read(columns, ...rows);
    assert.ok('refused' in result, rows.join());
    assert.deepEqual(result.refused.map(({ code, column }) => [code, column]), [[code, 'due_date']]);
  }
});

const abroad = (...rows: string[]) => {
  const columns = [...openItemsFile.header, ...openItemsFile.optional];
  const file = readCsv(Buffer.from([columns.join(), ...rows].join('\n')), openItemsFile);
  assert.ok('rows' in file);
  return judgeItems(file.rows, context);
};

test('a row in another currency takes its home value from the old books, and its tax in the same proportion', () => {
  const items = abroad(
    'invoice,1,Someone,2026-03-01,200,standard_sale,115.00,15.00,,,USD,200.00',
    'invoice,2,Someone,2026-03-01,200,zero_sale,-10.00,,,,USD,-16.67',
    'invoice,2,Someone,2026-03-01,200,zero_sale,30.00,,,,USD,50.00',
    'bill,3,Someone,2026-03-01,400,standard_purchase,100.00,13.04,held,,EUR,190.00',
    'bill,4,Someone,2026-03-01,400,standard_purchase,115.00,15.00,held,,,',
  );
  assert.ok(!('refused' in items));
  assert.deepEqual(
    items.map(({ currency, lines }) => [currency, lines.map(({ gross, tax, home }) => [gross, tax, home?.net, home?.tax, home?.gross])]),
    [
      ['USD', [[11500n, 1500n, 17391n, 2609n, 20000n]]],
      ['USD', [[-1000n, 0n, -1667n, 0n, -1667n], [3000n, 0n, 5000n, 0n, 5000n]]],
      ['EUR', [[10000n, 1304n, 16522n, 2478n, 19000n]]],
      [undefined, [[11500n, 1500n, undefined, undefined, undefined]]],
    ],
  );
  assert.deepEqual(totalsOf(items), {
    receivable: 0n,
    payable: 11500n,
    taxPending: 2609n - 2478n - 1500n,
    foreign: [
      { currency: 'EUR', receivable: 0n, payable: 10000n, receivableHome: 0n, payableHome: 19000n },
      { currency: 'USD', receivable: 13500n, payable: 0n, receivableHome: 23333n, payableHome: 0n },
    ],
  });
});

test('a row in another currency is refused without its value, with an unknown currency or beside another currency', () => {
  const zero = (number: number, end: string) => `invoice,${number},Someone,2026-03-01,200,zero_sale,10.00,,,,${end}`;
  for (const [rows, code] of [
    [[zero(1, 'USD,')], 'bad_amount'],
    [[zero(1, 'USD,-16.00')], 'bad_amount'],
    [[zero(1, 'NZD,16.00')], 'bad_amount'],
    [[zero(1, ',16.00')], 'bad_amount'],
    [[zero(1, 'GBP,16.00')], 'currency'],
    [[zero(1, 'USD,16.00'), zero(1, 'EUR,16.00')], 'two_currencies'],
    [[zero(1, 'USD,16.00'), zero(1, ',')], 'two_currencies'],
    [[zero(1, 'USD,0.00')], 'bad_amount'],
  ] as const) {
    const result = abroad(...rows);
    assert.ok('refused' in result, rows.join());
    assert.deepEqual(result.refused.map((problem) => problem.code), [code], rows.join());
  }
});

test('the tax of a row in another currency is compared at its home value, and a credit keeps its sign', () => {
  const taxed = (tax: string, gross: string, value: string) =>
    abroad(`bill,1,Someone,2026-03-01,400,standard_purchase,${gross},${tax},held,,USD,${value}`);
  const wrong = taxed('20.00', '115.00', '200.00');
  assert.ok('refused' in wrong);
  assert.deepEqual(wrong.refused.map(({ code }) => code), ['tax_above']);
  const items = abroad(
    'bill,1,Someone,2026-03-01,400,standard_purchase,230.00,30.00,held,,USD,400.00',
    'bill,1,Someone,2026-03-01,400,standard_purchase,-115.00,-15.00,held,,USD,-200.00',
  );
  assert.ok(!('refused' in items));
  assert.deepEqual(items[0].lines[1].home, { net: -17391n, tax: -2609n, gross: -20000n });
});

test('the opening balances are summed by role, and another currency with the value each pair carries', () => {
  const line = (account: string, role: string, side: 'debit' | 'credit', amount: bigint, currency = 'NZD') => ({
    account,
    role,
    side,
    amount,
    currency,
  });
  const lines = [
    line('owed', 'receivable', 'debit', 100n),
    line('owed', 'receivable', 'debit', 13500n, 'USD'),
    line('owing', 'payable', 'credit', 10000n, 'EUR'),
    line('clearing', 'fx_clearing', 'credit', 13500n, 'USD'),
    line('clearing', 'fx_clearing', 'debit', 23333n),
    line('clearing', 'fx_clearing', 'debit', 10000n, 'EUR'),
    line('clearing', 'fx_clearing', 'credit', 19000n),
  ];
  assert.deepEqual(openingTotals(lines, 'NZD'), {
    receivable: 100n,
    payable: 0n,
    taxPending: 0n,
    foreign: [
      { currency: 'EUR', receivable: 0n, payable: 10000n, receivableHome: 0n, payableHome: 19000n },
      { currency: 'USD', receivable: 13500n, payable: 0n, receivableHome: 23333n, payableHome: 0n },
    ],
  });
});

test('each opening entry pairs its own foreign amounts with its own home values', () => {
  const line = (entry: string, account: string, role: string | null, side: 'debit' | 'credit', amount: bigint, currency = 'NZD') =>
    ({ entry, account, role, side, amount, currency });
  const lines = [
    line('a', 'gateway', 'gateway_clearing', 'debit', 5000n, 'USD'),
    line('a', 'clearing', 'fx_clearing', 'credit', 5000n, 'USD'),
    line('a', 'clearing', 'fx_clearing', 'debit', 8000n),
    line('b', 'bank', null, 'debit', 100000n, 'USD'),
    line('b', 'owed', 'receivable', 'debit', 10000n, 'USD'),
    line('b', 'clearing', 'fx_clearing', 'credit', 100000n, 'USD'),
    line('b', 'clearing', 'fx_clearing', 'debit', 160000n),
    line('b', 'clearing', 'fx_clearing', 'credit', 10000n, 'USD'),
    line('b', 'clearing', 'fx_clearing', 'debit', 17000n),
  ];
  assert.deepEqual(openingTotals(lines, 'NZD').foreign, [
    { currency: 'USD', receivable: 10000n, payable: 0n, receivableHome: 17000n, payableHome: 0n },
  ]);
});

test('the templates the page offers are files the server takes', () => {
  const page = readFileSync(new URL('../../../web/src/app/books/unpaid.component.ts', import.meta.url), 'utf8');
  const offered = (name: string) => decodeURIComponent(new RegExp(`download="${name}"\\s+href="data:text/csv,([^"]+)"`).exec(page)![1]!).trim();
  assert.equal(offered('unpaid.csv'), openItemsFile.header.join());
  const [header, example] = offered('unpaid-usd.csv').split('\n');
  assert.equal(header, [...openItemsFile.header, ...openItemsFile.optional].join());
  const file = readCsv(Buffer.from(`${header}\n${example}`), openItemsFile);
  assert.ok('rows' in file);
  const items = judgeItems(file.rows, context);
  assert.ok(!('refused' in items), JSON.stringify(items, (_, value) => (typeof value === 'bigint' ? String(value) : value)));
  assert.deepEqual(totalsOf(items).foreign, [{ currency: 'USD', receivable: 100000n, payable: 0n, receivableHome: 165000n, payableHome: 0n }]);
});

test('what is owed at the start is net of a credit, so invoices without it come to more', () => {
  const line = (side: 'debit' | 'credit', amount: bigint) => ({ entry: 'opening', account: 'owed', role: 'receivable', side, amount, currency: 'NZD' });
  assert.equal(openingTotals([line('debit', 100000n), line('credit', 11500n)], 'NZD').receivable, 88500n);
});
