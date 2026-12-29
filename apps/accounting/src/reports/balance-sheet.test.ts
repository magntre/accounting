import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BalanceSheet } from '../../../../libs/api/src/routes.ts';
import { reportLines } from '../countries/nz/report-lines.ts';
import type { Database } from '../database/database.ts';
import { balanceSheet, buildBalanceSheet, type Balances } from './balance-sheet.ts';
import { balanceSheetCsv } from './export.ts';
import type { PlacedAccount } from './profit-and-loss.ts';
import type { Rates } from './translate.ts';
import type { Reads } from './trial-balance.ts';
import { asTheLedger } from '../../test/ledger-refusals.ts';

const account = (code: string, type: string, role: string | null = null, reportLine: string | null = null) =>
  ({ id: code, code, name: `Account ${code}`, type, role, bank: false, reportLine, ledgerAccount: code }) as PlacedAccount;

const chart = [
  account('100', 'asset', 'bank'),
  account('200', 'asset', 'receivable'),
  account('300', 'asset', null, 'furniture'),
  account('800', 'liability', 'payable'),
  account('820', 'liability', 'tax'),
  account('825', 'liability', 'tax_pending'),
  account('900', 'equity'),
  account('970', 'equity'),
  account('400', 'income'),
  account('600', 'expense'),
  { ...account('310', 'asset'), ledgerAccount: null },
];

const net = (balances: Record<string, bigint>, currency = 'NZD') =>
  new Map(Object.entries(balances).map(([code, amount]) => [`${code} ${currency}`, amount]));

const opening = {
  '100': 1000000n,
  '200': 230000n,
  '300': 300000n,
  '800': -57500n,
  '825': -22500n,
  '900': -10000n,
  '970': -1440000n,
};

const yearEnd = {
  '100': 4235500n,
  '200': 460000n,
  '300': 350000n,
  '800': -115000n,
  '820': -465500n,
  '825': -45000n,
  '900': -10000n,
  '970': -1440000n,
  '400': -8000000n,
  '600': 5030000n,
};

const sheet = (current: Balances, earlier: Balances | null = null) =>
  buildBalanceSheet(chart, reportLines, 'NZD', current, earlier);

const amounts = (report: Pick<BalanceSheet, 'sections'>) =>
  Object.fromEntries(report.sections.map(({ key, amount }) => [key, amount.amount]));

const lines = (report: Pick<BalanceSheet, 'sections'>) =>
  report.sections.flatMap((section) => section.lines.map((line) => [line.key, line.amount.amount]));

test("the plan's worked example to the cent, beside the year before", () => {
  const report = sheet({ at: net(yearEnd), yearBefore: net(opening) }, { at: net(opening), yearBefore: net({}) });
  assert.deepEqual(amounts(report), { assets: '5045500', liabilities: '625500', equity: '4420000' });
  assert.equal(report.difference.amount.amount, '0');
  assert.equal(report.difference.earlier?.amount, '0');
  assert.deepEqual(lines(report), [
    ['receivables', '460000'],
    ['bank', '4235500'],
    ['furniture', '350000'],
    ['payables', '115000'],
    ['tax_payable', '465500'],
    ['tax_unpaid_credit', '45000'],
    ['equity', '1450000'],
    ['year_earnings', '2970000'],
  ]);
  assert.deepEqual(
    report.sections.map(({ earlier }) => earlier?.amount),
    ['1530000', '80000', '1450000'],
  );
  assert.equal(report.sections[0].change?.amount, '3515500');
});

test("earlier years' profit is retained and this year's is its own line", () => {
  const before = { '400': -500000n, '600': 200000n };
  const report = sheet({ at: net({ '100': 450000n, '400': -900000n, '600': 450000n }), yearBefore: net(before) });
  assert.deepEqual(lines(report), [
    ['bank', '450000'],
    ['retained_earnings', '300000'],
    ['year_earnings', '150000'],
  ]);
  assert.equal(report.difference.amount.amount, '0');
});

test('with no balance date the earnings are one line', () => {
  const report = sheet({ at: net({ '100': 700n, '400': -900n, '600': 200n }), yearBefore: null });
  assert.deepEqual(lines(report), [
    ['bank', '700'],
    ['earnings', '700'],
  ]);
});

test('a balance that turns shows on the other side, each column by its own sign', () => {
  const turned = { '100': -5000n, '820': 3000n, '900': 2000n };
  const report = sheet({ at: net(turned), yearBefore: net({}) }, { at: net({ '100': 8000n, '900': -8000n }), yearBefore: net({}) });
  assert.deepEqual(
    report.sections.map(({ lines: held }) => held.map(({ key, amount, earlier }) => [key, amount.amount, earlier?.amount])),
    [
      [
        ['bank', '0', '8000'],
        ['tax_refundable', '3000', '0'],
      ],
      [['current_loans', '5000', '0']],
      [['equity', '-2000', '8000']],
    ],
  );
  assert.equal(report.difference.amount.amount, '0');
});

test('GST on unpaid bills and invoices is its own line, not money owed either way yet', () => {
  const named = (balance: bigint) =>
    sheet({ at: net({ '825': balance }), yearBefore: null }).sections.flatMap(({ lines: held }) => held.filter(({ accounts }) => accounts.length).map(({ name, amount }) => [name, amount.amount]));
  assert.deepEqual(named(300n), [['GST on unpaid bills and invoices, not claimed or owed yet', '300']]);
  assert.deepEqual(named(-4500n), [['GST on unpaid bills and invoices, not claimed or owed yet', '4500']]);
});

test('a difference is shown, and a foreign balance is listed and left out', () => {
  const at = new Map([...net({ '100': 1000n, '900': -600n }), ...net({ '200': 250n }, 'USD')]);
  const report = sheet({ at, yearBefore: null });
  assert.equal(report.difference.amount.amount, '400');
  assert.deepEqual(
    report.unconverted.map(({ code, currency, debit }) => [code, currency, debit?.amount]),
    [['200', 'USD', '250']],
  );
  const csv = balanceSheetCsv({
    ...report,
    date: '2028-03-31',
    comparedWith: null,
    currency: 'NZD',
    decimals: 2,
    oneMoment: true,
    final: false,
    changedWhileReading: false,
    unsettled: { count: 0, postings: [] },
    closedThrough: null,
    uncoded: 2,
  });
  assert.match(csv, /^section,line,box,code,name,currency,amount,previous balance date,change,note\r\n/);
  assert.match(csv, /\r\n,,,,Assets less liabilities and equity,NZD,4\.00,,,2 bank lines not coded yet are not in these figures; not final: a rate can be added or corrected later\r\n/);
  assert.match(csv, /\r\nnot converted,,,200,Account 200,USD,2\.50,/);
});

const march = { startsOn: '2000-01-01', balanceMonth: 3 };

function books(history: object[], opened?: string, imports: Record<string, object[]> = {}, rates: object[] = [], wanted: unknown[][] = [], late: object[] = [], moved: object[] = [], uncoded = 0, counted: unknown[][] = []) {
  const answers: [RegExp, object[]][] = [
    [/^SELECT count\(\*\)::int AS lines/, [{ lines: uncoded }]],
    [/^SELECT country/, [{ country: 'NZ' }]],
    [/^SELECT starts_on/, history],
    [/^SELECT r\.id/, []],
    [/^SELECT p\.posting_date/, opened ? [{ date: opened, profit: false }] : []],
    [/^SELECT ledger_id/, [{ ledgerId: 'ledger', currency: 'NZD' }]],
    [/^SELECT a\.id, a\.code/, chart],
    [/^SELECT external_id/, []],
    [/FROM rates/, rates],
    [/^SELECT a\.id AS account/, late],
    [/^SELECT a\.code, a\.name, m\.currency/, moved],
    [/^SELECT role, code, name/, []],
    [/^SELECT d\.kind/, []],
  ];
  const query = async (text: string, values: string[] = []) => {
    if (/FROM rates/.test(text)) wanted.push(values.slice(1));
    if (text.startsWith('SELECT count(*)::int AS lines')) counted.push(values);
    return {
      rows: text.startsWith('SELECT i.starts_on') ? (imports[values[1]] ?? []) : answers.find(([asked]) => asked.test(text))![1],
    };
  };
  return { withTenant: async (_: string, work: (client: object) => unknown) => work({ query }) } as unknown as Database;
}

const ledger = (rows: (date: string) => [string, string][], locked: string) =>
  asTheLedger(({
    getTrialBalance: async (_: string, __: string, date: string) => ({
      rows: rows(date).map(([code, debits]) => ({ account_id: code, external_id: code, currency: 'NZD', debits, credits: '0' })),
      final: date <= locked,
      locked_through: locked,
    }),
  })) as unknown as Reads;

async function asked(date: string, { compare = true, history = [march] as object[], opened = '', locked = '' } = {}) {
  const read = ledger((day) => [['100', day.replaceAll('-', '')]], locked);
  const found = await balanceSheet(books(history, opened || undefined), read, 'tenant', { date, compare, maxAgeDays: 7 });
  assert.ok(!('refused' in found), JSON.stringify(found));
  return found;
}

test('bank lines not coded up to the day are counted, on accounts in every currency', async () => {
  const counted: unknown[][] = [];
  const given = books([march], undefined, {}, [], [], [], [], 2, counted);
  const found = await balanceSheet(given, ledger(() => [], ''), 'tenant', { date: '2027-05-31', compare: false, maxAgeDays: 7 });
  assert.ok(!('refused' in found), JSON.stringify(found));
  assert.equal(found.uncoded, 2);
  assert.deepEqual(counted, [['tenant', '2027-05-31', null, null]]);
});

test('the sheet lists what left a bank account before its date and was booked after it', async () => {
  const row = { account: 'a', role: null, bank: true, code: '100', name: 'Cheque', kind: 'bank', currency: 'NZD' };
  const late = [{ ...row, date: '2027-05-28', bookedOn: '2027-06-01', debit: '-23000' }];
  const held = books([march], undefined, {}, [], [], late);
  const wanted = { date: '2027-05-31', compare: false, maxAgeDays: 7 };
  const found = await balanceSheet(held, ledger(() => [], ''), 'tenant', wanted);
  assert.ok(!('refused' in found), JSON.stringify(found));
  assert.deepEqual(found.bookedLater?.map(({ code, totals }) => [code, totals]), [['100', [{ amount: '-23000', currency: 'NZD' }]]]);
  assert.equal('bookedLater' in (await asked('2027-05-31', { compare: false })), false);
});

test('the comparison is the balance date before the year, when asked for and within the books', async () => {
  const beside = await asked('2027-05-31');
  assert.equal(beside.comparedWith, '2027-03-31');
  assert.equal(beside.sections[0].amount.amount, '20270531');
  assert.equal(beside.sections[0].earlier?.amount, '20270331');
  assert.equal((await asked('2027-05-31', { opened: '2027-03-31' })).comparedWith, '2027-03-31');
  for (const without of [{ compare: false, maxAgeDays: 7 }, { opened: '2027-04-01' }, { history: [] }]) {
    const alone = await asked('2027-05-31', without);
    assert.deepEqual([alone.comparedWith, alone.sections[0].earlier], [null, null]);
  }
});

const usdOnly = (date: string) => ({ account_id: '100', external_id: '100', currency: 'USD', debits: date.slice(0, 4), credits: '0' });

async function abroadAt(rates: object[], compare = false, locked = '') {
  const wanted: unknown[][] = [];
  const read = {
    getTrialBalance: async (_: string, __: string, date: string) => ({ rows: [usdOnly(date)], final: date <= locked, locked_through: locked }),
  } as unknown as Reads;
  const held = books([march], undefined, {}, rates, wanted);
  const found = await balanceSheet(held, read, 'tenant', { date: '2027-05-31', compare, maxAgeDays: 7 });
  assert.ok(!('refused' in found), JSON.stringify(found));
  return { found, wanted };
}

test('asked at carried values, a foreign balance takes what was booked for it and no rate is looked up', async () => {
  const at = async (balance: string) => {
    const wanted: unknown[][] = [];
    const moved = [{ code: '100', name: 'Account 100', currency: 'USD', balance, carried: '3500' }];
    const read = {
      getTrialBalance: async (_: string, __: string, date: string) => ({ rows: [usdOnly(date)], final: false, locked_through: '' }),
    } as unknown as Reads;
    const held = books([march], undefined, {}, [], wanted, [], moved);
    const found = await balanceSheet(held, read, 'tenant', { date: '2027-05-31', compare: false, maxAgeDays: 7, carried: true });
    assert.ok(!('refused' in found), JSON.stringify(found));
    return [found.sections[0].amount.amount, found.unconverted.map(({ currency }) => currency), wanted.length];
  };
  assert.deepEqual(await at('2027'), ['3500', [], 0]);
  assert.deepEqual(await at('2000'), ['0', ['USD'], 0]);
});

test('a foreign balance read from the ledger takes the rate of the date of its column', async () => {
  const usd = { currency: 'USD', date: '2027-05-30', quoted: '2', quote: 'home_per_foreign' };
  const { found, wanted } = await abroadAt([usd], true);
  assert.deepEqual(wanted, [
    ['USD', '2027-05-31', 7],
    ['USD', '2027-03-31', 7],
  ]);
  const [assets, , equity] = found.sections;
  assert.deepEqual([assets.amount.amount, equity.amount.amount, found.difference.amount.amount], ['4054', '4054', '0']);
  assert.deepEqual(equity.lines.map((line) => [line.key, line.amount.amount]), [['unrealised_exchange', '4054']]);
  assert.equal(found.converted[0].rateDate, '2027-05-30');
});

test('without a rate young enough the balance stays unconverted and the sheet is still given', async () => {
  const { found } = await abroadAt([]);
  assert.deepEqual([found.sections[0].amount.amount, found.converted], ['0', []]);
  assert.deepEqual(found.unconverted.map((held) => [held.code, held.debit?.amount]), [['100', '2027']]);
});

test('a locked date with money in another currency is not final: a rate can still be corrected', async () => {
  const usd = { currency: 'USD', date: '2027-05-30', quoted: '2', quote: 'home_per_foreign' };
  for (const rates of [[usd], []]) assert.equal((await abroadAt(rates, false, '2027-05-31')).found.final, false);
  assert.equal((await asked('2027-05-31', { locked: '2027-05-31' })).final, true);
});

test('books that do not balance in the home currency still show it beside translated money', () => {
  const report = translatedSheet(new Map([...abroad(), ...net({ '900': 5n })]));
  assert.equal(report.difference.amount.amount, '5');
});

test('a date before the opening date is refused', async () => {
  const found = await balanceSheet(books([march], '2027-04-01'), ledger(() => [], ''), 'tenant', {
    date: '2027-03-31',
    compare: false,
    maxAgeDays: 7,
  });
  assert.equal('refused' in found && found.refused[0].code, 'before_opening');
});

test('the sheet is final when its date is locked, and says when the books changed under it', async () => {
  assert.equal((await asked('2027-05-31', { locked: '2027-05-31' })).final, true);
  const open = await asked('2027-05-31', { locked: '2027-03-31' });
  assert.deepEqual([open.final, open.changedWhileReading, open.oneMoment], [false, false, true]);

  let reads = 0;
  const moving = ledger(() => [['400', String((reads += 1))]], '');
  const changed = await balanceSheet(books([march]), moving, 'tenant', { date: '2027-05-31', compare: false, maxAgeDays: 7 });
  assert.equal('changedWhileReading' in changed && changed.changedWhileReading, true);
});

const balance = (account: string, debit: string, credit = '0') => ({ startsOn: '', account, currency: 'NZD', debit, credit });

const filed = {
  '2026-03-31': [balance('100', '600'), balance('900', '0', '600')],
  '2027-03-31': [balance('100', '1000'), balance('900', '0', '100'), balance('400', '0', '900')],
};

async function imported(date: string, { opened = '2027-03-31', rows = (_: string): [string, string][] => [], compare = true, locked = '', uncoded = 0, counted = [] as unknown[][] } = {}) {
  const read = ledger(rows, locked);
  return balanceSheet(books([march], opened || undefined, filed, [], [], [], [], uncoded, counted), read, 'tenant', { date, compare, maxAgeDays: 7 });
}

test('a balance date before the books comes from the imported trial balance, compared with the one before it', async () => {
  const counted: unknown[][] = [];
  const found = await imported('2027-03-31', { opened: '2027-06-30', uncoded: 4, counted });
  assert.ok(!('refused' in found), JSON.stringify(found));
  assert.deepEqual([found.comparedWith, found.imported, found.final], ['2026-03-31', { amount: true, earlier: true, notAdded: false }, false]);
  assert.deepEqual([found.uncoded, counted], [0, []]);
  assert.deepEqual(
    found.sections[2].lines.map(({ key, amount, earlier }) => [key, amount.amount, earlier?.amount]),
    [
      ['equity', '100', '600'],
      ['year_earnings', '900', '0'],
    ],
  );
  assert.equal(found.difference.amount.amount, '0');
  const csv = balanceSheetCsv(found);
  assert.match(csv, /,"not final: an import can be withdrawn; amount and previous balance date: from an imported file, not proved against the books"\r\n/);
});

test('a date a file ends on comes from the file, and amounts in the books for it are not added', async () => {
  for (const opened of ['', '2027-03-31']) {
    const found = await imported('2027-03-31', { opened, rows: () => [['100', '7']] });
    assert.ok(!('refused' in found), JSON.stringify(found));
    assert.deepEqual(found.imported, { amount: true, earlier: true, notAdded: true });
    assert.equal(found.difference.amount.amount, '0');
    assert.deepEqual(found.sections[2].lines.map(({ amount }) => amount.amount), ['100', '900']);
    assert.match(balanceSheetCsv(found), /the books also hold amounts for an imported year, which are not added/);
  }
});

test('a date no file ends on stays refused, and the first imported year is compared with nothing', async () => {
  const none = await imported('2026-09-30');
  assert.equal('refused' in none && none.refused[0].code, 'before_opening');
  const first = await imported('2026-03-31', { opened: '' });
  assert.ok(!('refused' in first));
  assert.deepEqual([first.comparedWith, first.sections[0].earlier], [null, null]);
});

test('an account nothing was ever posted to keeps its imported balance', async () => {
  const imports = { '2027-03-31': [balance('310', '500'), balance('900', '0', '500')] };
  const found = await balanceSheet(books([march], '2027-06-30', imports), ledger(() => [], ''), 'tenant', {
    date: '2027-03-31',
    compare: false,
    maxAgeDays: 7,
  });
  assert.ok(!('refused' in found), JSON.stringify(found));
  assert.deepEqual([found.sections[0].amount.amount, found.difference.amount.amount], ['500', '0']);
});

test('an imported year stands beside a year before it that only the books hold', async () => {
  const found = await imported('2026-03-31', { opened: '', rows: (day) => (day === '2025-03-31' ? [['100', '7']] : []) });
  assert.ok(!('refused' in found), JSON.stringify(found));
  assert.deepEqual(
    [found.comparedWith, found.sections[0].earlier?.amount, found.imported],
    ['2025-03-31', '7', { amount: true, earlier: false, notAdded: false }],
  );
});

test('a locked date beside an imported year is not final', async () => {
  const found = await imported('2027-05-31', { locked: '2027-05-31' });
  assert.ok(!('refused' in found), JSON.stringify(found));
  assert.deepEqual([found.imported?.amount, found.imported?.earlier, found.final], [false, true, false]);
});


test('an empty year of the books is not set beside an imported one', async () => {
  const imports = { '2027-03-31': filed['2027-03-31'] };
  for (const [amount, comparedWith] of [['', null], ['7', '2026-03-31']]) {
    const read = ledger((day) => (day === '2026-03-31' && amount ? [['100', amount!]] : []), '');
    const found = await balanceSheet(books([march], undefined, imports), read, 'tenant', { date: '2027-03-31', compare: true, maxAgeDays: 7 });
    assert.ok(!('refused' in found), JSON.stringify(found));
    assert.equal(found.comparedWith, comparedWith);
  }
});

const foreignChart = [...chart, account('120', 'asset', 'bank'), account('130', 'asset', 'fx_clearing')];

const rate = (currency: string, quoted: string, quote: 'home_per_foreign' | 'foreign_per_home') =>
  [currency, { currency, date: '2025-12-30', quoted, quote }] as const;

const closing: Rates = new Map([rate('USD', '1.7', 'home_per_foreign'), rate('EUR', '0.625', 'foreign_per_home')]);

const abroad = () =>
  new Map([
    ...net({ '130': 70000n, '400': -160000n, '600': 90000n }),
    ...net({ '120': 100000n, '130': -100000n }, 'USD'),
    ...net({ '800': -50000n, '130': 50000n }, 'EUR'),
  ]);

const translatedSheet = (at = abroad(), rates: Rates | undefined = closing) =>
  buildBalanceSheet(foreignChart, reportLines, 'NZD', { at, yearBefore: null, rates }, null);

test('foreign balances are shown at the closing rate, with what they gained on a line of its own', () => {
  const report = translatedSheet();
  assert.deepEqual(lines(report), [
    ['bank', '170000'],
    ['payables', '80000'],
    ['earnings', '70000'],
    ['unrealised_exchange', '20000'],
  ]);
  assert.deepEqual(amounts(report), { assets: '170000', liabilities: '80000', equity: '90000' });
  assert.equal(report.difference.amount.amount, '0');
  assert.deepEqual(report.unconverted, []);
  assert.deepEqual(
    report.converted.map(({ code, currency, debit, credit, value, rate: at }) => [code, currency, debit?.amount, credit?.amount, value.amount, at]),
    [
      ['120', 'USD', '100000', undefined, '170000', '1.7'],
      ['800', 'EUR', undefined, '50000', '80000', '0.625'],
    ],
  );
});

test('money carried for foreign accounts that are now empty is a loss not yet taken', () => {
  const report = translatedSheet(net({ '130': 300n, '400': -300n }), new Map());
  assert.deepEqual(lines(report), [
    ['earnings', '300'],
    ['unrealised_exchange', '-300'],
  ]);
  assert.equal(report.difference.amount.amount, '0');
});

test('a missing rate or a foreign income leaves every balance as the books hold it', () => {
  const missing = translatedSheet(abroad(), new Map([rate('USD', '1.7', 'home_per_foreign')]));
  const earnedAbroad = translatedSheet(new Map([...abroad(), ...net({ '400': -100n, '120': 100n }, 'EUR')]));
  for (const report of [missing, earnedAbroad]) {
    assert.deepEqual(report.converted, []);
    assert.ok(['120', '800'].every((code) => report.unconverted.some((held) => held.code === code)));
    assert.ok(!lines(report).some(([key]) => key === 'unrealised_exchange'));
    assert.equal(report.difference.amount.amount, '0');
  }
});

test('a column without a rate stays unconverted beside one that has it', () => {
  const earlier = { at: abroad(), yearBefore: null, rates: new Map() };
  const report = buildBalanceSheet(foreignChart, reportLines, 'NZD', { at: abroad(), yearBefore: null, rates: closing }, earlier);
  const unrealised = report.sections.at(-1)!.lines.find(({ key }) => key === 'unrealised_exchange')!;
  assert.deepEqual([unrealised.amount.amount, unrealised.earlier?.amount], ['20000', '0']);
  assert.deepEqual(report.converted.map((held) => held.yearEarlier), [false, false]);
  assert.equal(report.difference.earlier?.amount, '0');
  assert.ok(report.unconverted.length > 0);
  const figures = report.sections.flatMap((section) => [section, ...section.lines, ...section.lines.flatMap((line) => line.accounts)]);
  assert.ok([...figures, report.difference].every(({ earlier: before, change }) => before && change === null));
  const home = { at: net({ '600': 5n, '400': -5n }), yearBefore: null, rates: new Map() };
  const beside = buildBalanceSheet(foreignChart, reportLines, 'NZD', home, earlier);
  assert.equal(beside.difference.change, null);
});

test('each column is translated at its own rates, and the file says which', () => {
  const earlier = { at: abroad(), yearBefore: null, rates: new Map([...closing, rate('USD', '1.5', 'home_per_foreign')]) };
  const report = buildBalanceSheet(foreignChart, reportLines, 'NZD', { at: abroad(), yearBefore: null, rates: closing }, earlier);
  const unrealised = report.sections.at(-1)!.lines.find(({ key }) => key === 'unrealised_exchange')!;
  assert.deepEqual([unrealised.amount.amount, unrealised.earlier?.amount, unrealised.change?.amount], ['20000', '0', '20000']);
  assert.deepEqual(report.converted.map((held) => held.yearEarlier), [false, false, true, true]);
  const file = balanceSheetCsv({
    ...report,
    date: '2025-12-31',
    comparedWith: '2025-03-31',
    currency: 'NZD',
    decimals: 2,
    oneMoment: true,
    final: true,
    changedWhileReading: false,
    unsettled: { count: 0, postings: [] },
    closedThrough: null,
    uncoded: 0,
  });
  const usd = file.split('\n').filter((row) => row.includes('converted at closing rate') && row.includes('USD'));
  assert.equal(usd.length, 2);
  assert.match(usd[0], /,"?USD"?,"?1000\.00"?,"?"?,.*in its line at 1700\.00 NZD, rate 1\.7 home_per_foreign of 2025-12-30/);
  assert.match(usd[1], /,"?USD"?,"?"?,"?1000\.00"?,.*in its line at 1500\.00 NZD, rate 1\.5 home_per_foreign of 2025-12-30/);
});
