import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BalanceSheet, ProfitAndLoss, YearEnd, YearEndLine } from '../../../../libs/api/src/routes.ts';
import { ir10 } from '../countries/nz/ir10.ts';
import { reportLines } from '../countries/nz/report-lines.ts';
import type { Database } from '../database/database.ts';
import { dayAfter } from '../dates.ts';
import { asTheLedger } from '../../test/ledger-refusals.ts';
import { buildBalanceSheet } from './balance-sheet.ts';
import { atCarried } from './carried.ts';
import { problemWithLine } from './year-end-typed.ts';
import { yearEndCsv } from './export.ts';
import type { Held } from './fx-position.ts';
import { buildProfitAndLoss, type PlacedAccount } from './profit-and-loss.ts';
import type { Reads } from './trial-balance.ts';
import { buildMoved, movementsOf, undepreciated, type Movement } from './year-end-moved.ts';
import { buildYearEnd, latestYearEnd, unplaced, yearEndPack } from './year-end.ts';

const account = (code: string, type: string, role: string | null = null, reportLine: string | null = null) =>
  ({ id: code, code, name: `Account ${code}`, type, role, bank: role === 'bank', reportLine, ledgerAccount: `l${code}` }) as PlacedAccount;

const chart = [
  account('100', 'asset', 'bank'),
  account('110', 'asset', 'receivable'),
  account('120', 'asset'),
  account('150', 'asset', null, 'vehicles'),
  account('200', 'liability', 'tax'),
  account('210', 'liability', 'payable'),
  account('300', 'equity'),
  account('310', 'equity', null, 'drawings'),
  account('400', 'income'),
  account('500', 'expense', null, 'purchases'),
  account('510', 'expense', null, 'closing_stock'),
  account('610', 'expense', null, 'salaries'),
  account('640', 'expense', null, 'income_tax'),
  account('900', 'asset', 'fx_clearing'),
];

const net = (balances: Record<string, bigint>, currency = 'NZD') =>
  new Map(Object.entries(balances).map(([code, amount]) => [`l${code} ${currency}`, amount]));

const atYearEnd = {
  '100': 11_250_000n,
  '110': 11_500_000n,
  '120': 800_000n,
  '150': 3_000_000n,
  '200': -2_250_000n,
  '210': -3_100_000n,
  '300': -10_000_000n,
  '310': 500_000n,
  '400': -20_000_000n,
  '500': 5_000_000n,
  '510': -800_000n,
  '610': 4_000_000n,
  '640': 100_000n,
};

const unsettled = { count: 0, postings: [] };
const read = { oneMoment: true, changedWhileReading: false, unsettled, closedThrough: null, uncoded: 0 };

const pack = (at = net(atYearEnd), typed: YearEndLine[] = [], moved?: Parameters<typeof buildYearEnd>[4]): YearEnd => {
  const profit: ProfitAndLoss = {
    from: '2026-04-01',
    to: '2027-03-31',
    comparedWith: null,
    months: [],
    currency: 'NZD',
    decimals: 2,
    final: true,
    ...read,
    ...buildProfitAndLoss(chart, reportLines, 'NZD', at, null),
  };
  const sheet: BalanceSheet = {
    date: '2027-03-31',
    comparedWith: null,
    currency: 'NZD',
    decimals: 2,
    final: true,
    ...read,
    ...buildBalanceSheet(chart, reportLines, 'NZD', { at, yearBefore: new Map() }, null),
  };
  return buildYearEnd(ir10, reportLines, profit, sheet, moved, typed);
};

const boxes = (report: YearEnd) => Object.fromEntries(report.boxes.map(({ box, amount }) => [box, amount?.amount ?? null]));
const differences = (report: YearEnd) => report.checks.map(({ key, difference }) => [key, difference.amount]);

test('the form has every box from 2 to 60 once', () => {
  assert.deepEqual(
    ir10.boxes.map(({ box }) => box),
    Array.from({ length: 59 }, (_, at) => String(at + 2)),
  );
});

test('a worked year fills the boxes of the books, to the cent, and both checks agree', () => {
  const report = pack();
  const filled = Object.fromEntries(Object.entries(boxes(report)).filter(([, amount]) => amount !== null && amount !== '0'));
  assert.deepEqual(filled, {
    2: '20000000',
    4: '5000000',
    5: '800000',
    6: '15800000',
    11: '15800000',
    22: '4000000',
    25: '4000000',
    27: '11800000',
    30: '11500000',
    31: '11250000',
    32: '800000',
    33: '3000000',
    43: '26550000',
    45: '3100000',
    47: '2250000',
    48: '5350000',
    50: '5350000',
    51: '21200000',
  });
  assert.deepEqual(differences(report), [
    ['profit', '0'],
    ['balance', '0'],
  ]);
});

test('the year says how many bank lines up to its end are not coded, earlier ones too, in the file as well', () => {
  const read = { from: '2026-04-01', currency: 'NZD', decimals: 2, sections: [], unconverted: [] };
  const profit = { ...read, netProfit: { amount: { amount: '0', currency: 'NZD' } }, uncoded: 1 };
  const found = buildYearEnd(ir10, reportLines, profit as unknown as ProfitAndLoss, { ...read, date: '2027-03-31', uncoded: 3, oneMoment: true, final: true, unsettled: { count: 0, postings: [] } } as unknown as BalanceSheet);
  assert.deepEqual(found.look, [{ key: 'uncoded', account: null, lines: 3 }]);
  assert.match(yearEndCsv(found), /3 bank lines not coded yet are not in these figures/);
});

test('a box the books cannot fill has no amount, never zero', () => {
  const empty = Object.entries(boxes(pack())).filter(([, amount]) => amount === null);
  assert.deepEqual(empty.map(([box]) => box), ['26', '28', '29', '52', '53', '54', '55', '56', '57', '58', '59', '60']);
});

const line = (box: string, label: string, amount: bigint, code?: string): YearEndLine =>
  ({ id: label, box, label, amount: { amount: String(amount), currency: 'NZD' }, ...(code && { account: { code, name: `Account ${code}` } }) });

test('typed lines fill their box and box 29 adds the adjustments, with both checks still agreeing', () => {
  const report = pack(undefined, [
    line('28', 'Entertainment, half', 40_000n),
    line('28', 'Rebate already taxed', -10_000n),
    line('52', 'Tax depreciation schedule', 123_456n),
  ]);
  const found = boxes(report);
  assert.deepEqual(['26', '27', '28', '29', '52', '53'].map((box) => found[box]), [null, '11800000', '30000', '11830000', '123456', null]);
  assert.deepEqual(differences(report), [
    ['profit', '0'],
    ['balance', '0'],
  ]);
  const adjustments = report.boxes.find(({ box }) => box === '28')!;
  assert.equal(adjustments.typed, true);
  assert.deepEqual(adjustments.accounts.map(({ code, name, amount }) => [code, name, amount.amount]), [['', 'Entertainment, half', '40000'], ['', 'Rebate already taxed', '-10000']]);
  assert.match(yearEndCsv(report), /\r\nIR10,28,Tax adjustments,,"Entertainment, half",NZD,400\.00,typed by hand\r\n/);
});

test('an exceptional item moves from the box of its account to box 26, and box 27 stays the profit', () => {
  const report = pack(undefined, [line('26', 'Sale of a round', 1_500_000n, '400'), line('26', 'Claim paid', 250_000n, '610')]);
  const found = boxes(report);
  assert.deepEqual(['2', '6', '11', '22', '25', '26', '27'].map((box) => found[box]), ['18500000', '14300000', '14300000', '3750000', '3750000', '1250000', '11800000']);
  assert.deepEqual(differences(report)[0], ['profit', '0']);
  const listed = (number: string) => report.boxes.find(({ box }) => box === number)!.accounts.map(({ code, name, amount }) => [code, name, amount.amount]);
  assert.deepEqual(listed('2'), [['400', 'Account 400', '20000000'], ['400', 'Sale of a round (to box 26)', '-1500000']]);
  assert.deepEqual(listed('26'), [['400', 'Sale of a round', '1500000'], ['610', 'Claim paid', '-250000']]);
  assert.equal(report.exceptional.accounts.find(({ code }) => code === '400')!.amount.amount, '18500000');
  assert.deepEqual(report.look, []);
});

test('closing stock taken out lowers box 27 and box 26 gives it back', () => {
  const found = boxes(pack(undefined, [line('26', 'Stock written back', 100_000n, '510')]));
  assert.deepEqual(['5', '26', '27'].map((box) => found[box]), ['700000', '100000', '11800000']);
});

test('an exceptional item its account no longer covers is listed to check, and one without a box is left out', () => {
  const over = pack(undefined, [line('26', 'Too much', 4_000_001n, '610')]);
  assert.deepEqual([boxes(over)['22'], boxes(over)['26'], differences(over)[0]], ['-1', '-4000001', ['profit', '0']]);
  assert.deepEqual(over.look, [{ key: 'exceptional', account: { code: '610', name: 'Account 610' } }]);
  const gone = pack(undefined, [line('26', 'Moved away', 1n, '100')]);
  assert.deepEqual([boxes(gone)['26'], gone.look.map(({ key }) => key)], [null, ['exceptional']]);
});

test('a typed line fills box 57 where the books do not, and is left out where they do', () => {
  const typed = [line('57', 'Taken home', 7_000n), line('55', 'Van sold', 9_000n)];
  const unfilled = pack(undefined, typed);
  assert.deepEqual(['55', '57'].map((box) => boxes(unfilled)[box]), ['9000', '7000']);
  const moved = { boxes: new Map([['57', { amount: { amount: '100', currency: 'NZD' }, accounts: [] }]]), look: [] };
  const filled = pack(undefined, typed, moved as Parameters<typeof buildYearEnd>[4]).boxes.find(({ box }) => box === '57')!;
  assert.deepEqual([filled.amount!.amount, filled.typed], ['100', undefined]);
});

test('adjustments that come to nothing still fill the taxable profit, and exceptional items alone do not', () => {
  assert.equal(boxes(pack(undefined, [line('28', 'None this year', 0n)]))['29'], '11800000');
  assert.equal(boxes(pack(undefined, [line('26', 'Claim paid', 50_000n, '610')]))['29'], null);
});

test('a typed line names a box that is typed, says what it is, and is below zero only where the box takes it', () => {
  const code = (box: string, label: string, amount: string, account?: string) => problemWithLine(ir10, { box, label, amount, account })?.code;
  assert.deepEqual(
    [code('28', 'Half of entertainment', '-1'), code('26', 'x'.repeat(100), '0', '400'), code('60', 'Ute', '1')],
    [undefined, undefined, undefined],
  );
  assert.deepEqual(
    [code('27', 'x', '1'), code('58', 'x', '1'), code('99', 'x', '1')],
    ['box_not_typed', 'box_not_typed', 'box_not_typed'],
  );
  assert.deepEqual([code('26', 'x', '1'), code('28', 'x', '1', '400'), code('26', 'x', '-1', '400'), code('55', 'x', '-1')], ['account', 'account', 'negative', 'negative']);
  assert.deepEqual([code('28', '  ', '1'), code('28', 'x'.repeat(101), '1'), code('28', 'a\u0000b', '1')], ['label', 'label', 'label']);
  assert.deepEqual([code('28', 'x', '1.5'), code('28', 'x', '1'.repeat(16)), code('28', 'x', '')], ['amount', 'amount', 'amount']);
  assert.deepEqual([code('52', 'x', '-1'), code('53', 'x', '-1'), code('59', 'x', '-1'), code('60', 'x', '-1')], ['negative', 'negative', 'negative', 'negative']);
});

test('equity lists its accounts and the profit, and closing stock is shown as a positive amount', () => {
  const listed = (number: string) => pack().boxes.find(({ box }) => box === number)!.accounts.map(({ code, name, amount }) => [code, name, amount.amount]);
  assert.deepEqual(listed('51'), [
    ['300', 'Account 300', '10000000'],
    ['310', 'Account 310', '-500000'],
    ['', 'Profit this year', '11700000'],
  ]);
  assert.deepEqual(listed('5'), [['510', 'Account 510', '800000']]);
});

test('books that do not balance are shown with the difference, not plugged, in the file too', () => {
  const report = pack(net({ ...atYearEnd, '120': 800_100n }));
  assert.deepEqual(differences(report)[1], ['balance', '100']);
  const csv = yearEndCsv(report);
  assert.match(csv, /^form,box,name,code,account,currency,amount,note\r\n/);
  assert.match(csv, /\r\nIR10,26,Exceptional items,,Box total,NZD,,not filled from the books: not zero\r\n/);
  assert.match(csv, /\r\nIR10,31,Cash and deposits,,Box total,NZD,112500\.00,total assets less total liabilities differs from owners' equity by 1\.00\r\n/);
});

test('a foreign balance takes what was booked for it: money in, money owed, and the exchange account is netted away', () => {
  const at = new Map([
    ...net({ '900': 850n }),
    ...net({ '100': 1000n, '210': -500n, '900': -500n }, 'USD'),
  ]);
  const held: Held[] = [
    { kind: 'account', code: '100', name: '', currency: 'USD', balance: 1000n, carried: 1650n },
    { kind: 'payable', code: '210', name: '', currency: 'USD', balance: 500n, carried: 800n },
  ];
  assert.deepEqual(atCarried(chart, 'NZD', at, held), net({ '100': 1650n, '210': -800n }));
});

test('a foreign balance that what was booked does not explain stays in its currency, and its home side is not left in to hide it', () => {
  const at = new Map([...net({ '900': 1500n }), ...net({ '100': 1000n, '900': -1000n }, 'USD')]);
  const held: Held[] = [{ kind: 'account', code: '100', name: '', currency: 'USD', balance: 900n, carried: 1500n }];
  assert.deepEqual(atCarried(chart, 'NZD', at, held), net({ '100': 1000n }, 'USD'));
});

const whileOpen = { to: '2027-03-31', now: new Date('2026-12-01T00:00:00Z') };

async function yearRead(answered: [RegExp, object[]][] = [], asked: { to?: string; now: Date } = whileOpen, more: [string, string][] = []) {
  const chartRows = [account('100', 'asset', 'bank'), account('300', 'equity'), account('400', 'income')];
  const movement = { code: '100', name: 'Account 100', currency: 'USD', balance: '1000', carried: '1700' };
  const answers: [RegExp, object[]][] = [
    ...answered,
    [/^SELECT count\(\*\)::int AS lines/, [{ lines: 0 }]],
    [/^SELECT country/, [{ country: 'NZ' }]],
    [/^SELECT starts_on/, [{ startsOn: '2000-01-01', balanceMonth: 3 }]],
    [/^SELECT ledger_id/, [{ ledgerId: 'ledger', currency: 'NZD' }]],
    [/^SELECT time_zone/, [{ timeZone: 'Pacific/Auckland' }]],
    [/^SELECT a\.id, a\.code/, chartRows],
    [/^SELECT a\.code, a\.name, m\.currency/, [movement]],
  ];
  const query = async (text: string) => ({ rows: answers.find(([asked]) => asked.test(text))?.[1] ?? [] });
  const database = { withTenant: async (_: string, work: (client: object) => unknown) => work({ query }) } as unknown as Database;
  const row = (code: string, currency: string, debits: string, credits = '0') => ({ account_id: `l${code}`, external_id: code, currency, debits, credits });
  const ledger = asTheLedger({
    getTrialBalance: async (_: string, __: string, date: string) => ({
      rows:
        date === '2027-03-31'
          ? [row('100', 'USD', '1000'), row('300', 'NZD', '0', '1000'), row('400', 'NZD', '0', '700'), ...more.map(([code, debits]) => row(code, 'NZD', debits))]
          : [row('400', 'NZD', '0', '200')],
      final: true,
      locked_through: '2027-03-31',
    }),
  }) as unknown as Reads;
  const found = await yearEndPack(database, ledger, 'tenant', { ...asked, maxAgeDays: 7 });
  assert.ok(!('refused' in found), JSON.stringify(found));
  return found;
}

test('a year read from the books takes the year for the profit and carried values at its end', async () => {
  const found = await yearRead();
  assert.deepEqual([found.from, found.to], ['2026-04-01', '2027-03-31']);
  assert.ok(found.look.some(({ key }) => key === 'closing_value_later'));
  assert.equal(found.foreign, null);
  assert.match(yearEndCsv(found), /are valued at the end of the year once it has ended/);
  assert.deepEqual([boxes(found)['2'], boxes(found)['31'], boxes(found)['51']], ['500', '1700', '1700']);
  assert.deepEqual(differences(found), [
    ['profit', '0'],
    ['balance', '0'],
  ]);
});

test('a year that has ended says why a foreign balance could not be valued', async () => {
  const found = await yearRead([], { to: '2027-03-31', now: new Date('2027-05-01T00:00:00Z') });
  assert.match(yearEndCsv(found), /could not be valued at the end of the year: there is no USD rate for 2027-03-31/);
});

test('a year has not ended on its last day where the books are kept', async () => {
  const lastDay = await yearRead([], { to: '2027-03-31', now: new Date('2027-03-31T10:00:00Z') });
  assert.ok(lastDay.look.some(({ key }) => key === 'closing_value_later'));
  const nextDay = await yearRead([], { to: '2027-03-31', now: new Date('2027-03-31T11:00:00Z') });
  assert.ok(nextDay.look.some(({ key }) => key === 'no_closing_value'));
});

test('books opened inside the year still name a fixed asset with no depreciation', async () => {
  const chartRows = [account('100', 'asset', 'bank'), account('150', 'asset', null, 'vehicles'), account('300', 'equity'), account('400', 'income')];
  const found = await yearRead([[/AS date, EXISTS/, [{ date: '2026-07-31', profit: false }]], [/^SELECT a\.id, a\.code/, chartRows]], whileOpen, [['150', '5000']]);
  assert.deepEqual(found.look.filter(({ key }) => key === 'not_depreciated').map(({ account: held }) => held?.code), ['150']);
});

test('a foreign position that can be valued is given, with nothing to look at for it', async () => {
  const rate = { currency: 'USD', date: '2027-03-31', quoted: '2', quote: 'home_per_foreign', source: 'made up', number: 1 };
  const found = await yearRead([[/^SELECT currency, rate_date/, [rate]]]);
  assert.deepEqual(found.foreign?.map(({ code, value }) => [code, value.amount]), [['100', '2000']]);
  assert.ok(!found.look.some(({ key }) => key === 'no_closing_value'));
});

test('a year that holds imported figures fills no box from what moved, and says why', async () => {
  const imported = { startsOn: '2026-04-01', account: 'l400', currency: 'NZD', debit: '0', credit: '100' };
  const found = await yearRead([[/FROM history_imports i/, [imported]]]);
  assert.ok(found.look.some(({ key }) => key === 'imported_year'));
  assert.deepEqual([boxes(found)['54'], boxes(found)['56']], [null, null]);
});

test('books opened on or after the first day of the year fill no box from what moved, and say why', async () => {
  for (const [date, inside] of [['2026-03-31', false], ['2026-04-01', true], ['2026-07-01', true]] as const) {
    const found = await yearRead([[/AS date, EXISTS/, [{ date, profit: false }]]]);
    const opened = found.look.find(({ key }) => key === 'opened_in_year');
    assert.equal(opened?.day, inside ? dayAfter(date) : undefined, date);
    assert.equal(boxes(found)['54'] === null, inside, date);
  }
});

test('opening balances that carry income and expenses are not said to be missing them', async () => {
  const found = await yearRead([[/AS date, EXISTS/, [{ date: '2026-07-31', profit: true }]]]);
  assert.deepEqual(found.look.filter(({ day }) => day).map(({ key, day }) => [key, day]), [['opened_with_figures', '2026-08-01']]);
  assert.match(yearEndCsv(found), /do not add those again/);
  assert.doesNotMatch(yearEndCsv(found), /before that are not here/);
});

test('the file holds each foreign balance with both values, and what to look at', () => {
  const nzd = (amount: string) => ({ amount, currency: 'NZD' });
  const held = { kind: 'account', code: '100', name: 'Account 100', currency: 'USD', balance: { amount: '1000', currency: 'USD' }, carried: nzd('1650'), value: nzd('1700') };
  const file = yearEndCsv({
    ...pack(),
    foreign: [held] as unknown as YearEnd['foreign'],
    look: [{ key: 'other_currency', account: { code: '150', name: 'Account 150' } }, { key: 'imported_year', account: null }],
  });
  assert.match(file, /\r\nforeign balance,,account,100,Account 100,USD,10\.00,"carried 16\.50 NZD, at the closing rate 17\.00 NZD"\r\n/);
  assert.match(file, /\r\nlook at,,,150,Account 150,,,entries on this account in another currency are not in its box\r\n/);
  assert.match(file, /\r\nlook at,,,,,,,"the year holds imported figures/);
});

test('what is not converted is listed once, with its balance at the end of the year, and in the file', () => {
  const plain = pack();
  const usd = (debit: string) => ({ code: '100', name: 'Account 100', currency: 'USD', decimals: 2, debit: { amount: debit, currency: 'USD' }, credit: null });
  const { boxes: _, checks: __, form: ___, ...read } = plain;
  const profit = { ...read, sections: [], netProfit: { amount: { amount: '0', currency: 'NZD' } }, unconverted: [usd('100')] };
  const sheet = { ...read, date: '2027-03-31', sections: [], unconverted: [usd('250')], imported: { amount: true, earlier: true, notAdded: false } };
  const found = buildYearEnd(ir10, reportLines, profit as unknown as ProfitAndLoss, sheet as unknown as BalanceSheet);
  assert.deepEqual(found.unconverted, [usd('250')]);
  assert.deepEqual(found.imported, { amount: true, earlier: false, notAdded: false });
  assert.match(yearEndCsv(found), /\r\nnot converted,,,100,Account 100,USD,2\.50,"debit, not in the boxes"\r\n/);
});

const owned = [
  account('150', 'asset', null, 'vehicles'),
  account('160', 'asset', null, 'vehicles'),
  account('320', 'equity', null, 'dividends_paid'),
  account('310', 'equity', null, 'drawings'),
  account('130', 'asset', null, 'current_account_asset'),
  account('230', 'liability', null, 'current_account_liability'),
];
const moved = (posting: string, account: string, net: string, kind = 'bank', currency = 'NZD', earlier = false, undone: string | null = null): Movement =>
  ({ posting, kind, account, currency, net, earlier, undone, writeDown: false, depreciates: false });
const sheetOf = (at: Record<string, bigint>) =>
  ({ sections: buildBalanceSheet(owned, reportLines, 'NZD', { at: net(at), yearBefore: new Map() }, null).sections }) as BalanceSheet;
const filledBy = (rows: Movement[] | null, at: Record<string, bigint> = {}) => {
  const { boxes, look } = buildMoved(ir10, reportLines, 'NZD', owned, rows, sheetOf(at));
  return { amounts: Object.fromEntries([...boxes].map(([box, { amount }]) => [box, amount!.amount])), look };
};

test('additions are what was spent: a purchase less its reversal, less a supplier credit, not a sale, a transfer or an undone sale', () => {
  const rows = [
    moved('bought', '150', '3000000'),
    moved('again', '150', '500000'),
    moved('undone', '150', '-500000', 'reversal'),
    moved('sold', '150', '-900000'),
    moved('sale undone', '150', '900000', 'reversal'),
    moved('supplier credit', '150', '-200000', 'credit'),
    moved('credit given', '150', '-50000', 'credit'),
    moved('credit undone', '150', '50000', 'reversal', 'NZD', false, 'credit'),
    moved('renamed', '150', '-700000'),
    moved('renamed', '160', '700000'),
  ];
  assert.equal(filledBy(rows).amounts['54'], '2800000');
});

test('a trade-in is counted net and listed, and a line in another currency is listed, not added', () => {
  const found = filledBy([
    moved('traded', '160', '3000000'),
    moved('traded', '150', '-900000'),
    moved('abroad', '150', '400000', 'bank', 'USD'),
  ]);
  assert.equal(found.amounts['54'], '2100000');
  assert.deepEqual(found.look, [
    { key: 'netted', account: { code: '150', name: 'Account 150' } },
    { key: 'credited', account: { code: '150', name: 'Account 150' } },
    { key: 'other_currency', account: { code: '150', name: 'Account 150' } },
  ]);
});

test('a reversal of an entry of an earlier year is in the box and listed', () => {
  const found = filledBy([moved('undone', '150', '-500000', 'reversal', 'NZD', true)]);
  assert.equal(found.amounts['54'], '-500000');
  assert.deepEqual(found.look, [{ key: 'earlier_reversed', account: { code: '150', name: 'Account 150' } }]);
});

test('a supplier credit note on a fixed asset is listed, since its bill may be of an earlier year', () => {
  const found = filledBy([moved('credit given', '150', '-50000', 'credit')]);
  assert.equal(found.amounts['54'], '-50000');
  assert.deepEqual(found.look, [{ key: 'credited', account: { code: '150', name: 'Account 150' } }]);
});

test('money taken back out of a fixed asset by a journal or the bank leaves box 54 as it is, and is listed', () => {
  for (const kind of ['journal', 'bank']) {
    const found = filledBy([moved('bought', '160', '500000'), moved('back', '160', '-100000', kind)]);
    assert.equal(found.amounts['54'], '500000', kind);
    assert.deepEqual(found.look, [{ key: 'credited', account: { code: '160', name: 'Account 160' } }], kind);
  }
});

test('a fixed asset written down to a depreciation account is not listed, and leaves box 54 as it is', () => {
  const rows = [{ ...moved('d', '150', '-500', 'journal'), writeDown: true }];
  const found = filledBy(rows);
  assert.equal(found.amounts['54'], '0');
  assert.deepEqual(found.look, []);
});

test('drawings credited against depreciation are still listed', () => {
  const found = filledBy([{ ...moved('d', '310', '-500', 'journal'), writeDown: true }]);
  assert.deepEqual(found.look, [{ key: 'credited', account: { code: '310', name: 'Account 310' } }]);
});

test('a movement larger than a number can hold stays exact', () => {
  assert.equal(filledBy([moved('plant', '160', '9007199254740993')]).amounts['54'], '9007199254740993');
});

test('dividends and drawings are their movements, and money back out of them is listed to look at', () => {
  const found = filledBy([moved('paid', '320', '100000'), moved('took', '310', '600000'), moved('back', '310', '-100000')]);
  assert.deepEqual([found.amounts['56'], found.amounts['57']], ['100000', '500000']);
  assert.deepEqual(found.look, [{ key: 'credited', account: { code: '310', name: 'Account 310' } }]);
});

test('the current accounts add to one figure: owed by the business less owed to it', () => {
  assert.equal(filledBy([], { '130': 200_000n, '230': -900_000n }).amounts['58'], '700000');
  assert.equal(filledBy([], { '130': 200_000n }).amounts['58'], '-200000');
});

test('where what moved is not known, only the current accounts are filled', () => {
  assert.deepEqual(Object.keys(filledBy(null).amounts), ['58']);
});

test('a fixed asset is named unless depreciation was booked against its report line in the year', () => {
  const named = (rows: Movement[]) => undepreciated(ir10, reportLines, owned, rows, sheetOf({ '150': 5000n, '160': -1000n, '130': 700n })).map((item) => item.account!.code);
  const writtenDown = { ...moved('wear', '160', '-1000', 'journal'), depreciates: true };
  assert.deepEqual(named([]), ['150']);
  assert.deepEqual(named([moved('sold', '150', '-100')]), ['150']);
  assert.deepEqual(undepreciated(ir10, reportLines, owned, [], sheetOf({ '150': 0n })), []);
  const premises = [account('170', 'asset', null, 'land'), account('180', 'asset', null, 'buildings')];
  const held = buildBalanceSheet(premises, reportLines, 'NZD', { at: net({ '170': 5000n, '180': 5000n }), yearBefore: new Map() }, null);
  assert.deepEqual(undepreciated(ir10, reportLines, premises, [], { sections: held.sections } as BalanceSheet), []);
  assert.deepEqual(named([writtenDown]), []);
  assert.deepEqual(named([writtenDown, { ...moved('wear', '150', '5000', 'journal'), depreciates: true }]), []);
  assert.deepEqual(named([writtenDown, { ...moved('wear undone', '160', '1000', 'reversal'), depreciates: true }]), ['150']);
  assert.deepEqual(named([writtenDown, { ...moved('other money', '160', '2000', 'reversal', 'USD'), depreciates: true }]), []);
});

test('what moved is read for the accounts of those boxes only, and not at all without one', async () => {
  const asked: unknown[][] = [];
  const client = { query: async (_: string, values: unknown[]) => ({ rows: asked.push(values) && [] }) } as never;
  const year = { from: '2026-04-01', to: '2027-03-31' };
  await movementsOf(client, 'tenant', year, ir10, reportLines, [account('100', 'asset', 'bank'), ...owned]);
  await movementsOf(client, 'tenant', year, ir10, reportLines, [account('100', 'asset', 'bank')]);
  assert.deepEqual(asked, [['tenant', '2026-04-01', '2027-03-31', ['150', '160', '320', '310'], []]]);
});

test('an account with an amount and no report line chosen is listed, one placed by its role is not', () => {
  const found = unplaced(reportLines, chart, pack().boxes).map(({ account: held }) => held!.code);
  assert.deepEqual(found, ['120', '300', '400']);
  const emptied = pack(net({ ...atYearEnd, '120': 0n })).boxes;
  assert.deepEqual(unplaced(reportLines, chart, emptied).map(({ account: held }) => held!.code), ['300', '400']);
});

test('the opening balances account is not listed as lacking a report line', () => {
  const boxes = [{ accounts: [{ code: 'OPENING', amount: { amount: '5000', currency: 'NZD' } }] }] as unknown as YearEnd['boxes'];
  const listed = (role: string | null) => unplaced(reportLines, [account('OPENING', 'equity', role)], boxes).map(({ key }) => key);
  assert.deepEqual([listed('opening_balances'), listed(null)], [[], ['no_report_line']]);
});

test('a bank account left on the general line of its type is listed, a specific choice is not', () => {
  const chosen = (reportLine: string) => [{ ...account('100', 'asset', 'bank'), bank: true, role: null, reportLine }];
  const listed = (reportLine: string) => unplaced(reportLines, chosen(reportLine), pack(net({ '100': 5_000n })).boxes).map(({ key }) => key);
  assert.deepEqual(listed('other_current_assets'), ['general_line']);
  assert.deepEqual(listed('term_deposits'), []);
  const plain = [{ ...account('100', 'asset', 'bank'), bank: false, role: null, reportLine: 'other_current_assets' }];
  assert.deepEqual(unplaced(reportLines, plain, pack(net({ '100': 5_000n })).boxes), []);
});

function books(history: object[]) {
  const query = async (text: string) => ({
    rows: /^SELECT country/.test(text) ? [{ country: 'NZ' }] : /^SELECT starts_on/.test(text) ? history : [],
  });
  return { withTenant: async (_: string, work: (client: object) => unknown) => work({ query }) } as unknown as Database;
}

test('only the last day of a financial year is asked for, and there must be a balance date', async () => {
  const code = async (to: string, history: object[]) => {
    const found = await yearEndPack(books(history), {} as Reads, 'tenant', { to, maxAgeDays: 7, now: new Date() });
    return 'refused' in found ? found.refused.map((each) => each.code) : [];
  };
  assert.deepEqual(await code('2027-03-30', [{ startsOn: '2000-01-01', balanceMonth: 3 }]), ['not_year_end']);
  assert.deepEqual(await code('2027-03-31', []), ['no_balance_date']);
  const early = await yearEndPack(books([{ startsOn: '2000-01-01', balanceMonth: 3 }]), {} as Reads, 'tenant', { to: '2027-03-30', maxAgeDays: 7, now: new Date() });
  assert.equal('refused' in early && early.refused[0]!.value, '2027-03-31');
});

test('with no day asked the last ended year is shown, or the first year while none has ended', () => {
  const march = [{ startsOn: '2000-01-01', balanceMonth: 3 }];
  assert.equal(latestYearEnd('2026-12-28', null, march), '2026-03-31');
  assert.equal(latestYearEnd('2026-03-31', null, march), '2025-03-31');
  assert.equal(latestYearEnd('2027-05-01', { date: '2027-03-30' }, march), '2027-03-31');
  assert.equal(latestYearEnd('2027-05-01', { date: '2027-03-31' }, march), '2028-03-31');
  assert.equal(latestYearEnd('2027-05-01', { date: '2027-04-01' }, march), '2028-03-31');
});

test('with no day asked the year that has ended is the one by the date in the books’ time zone', async () => {
  const zone: [RegExp, object[]] = [/^SELECT time_zone/, [{ timeZone: 'Pacific/Auckland' }]];
  const found = await yearRead([zone], { now: new Date('2027-03-31T12:00:00Z') });
  assert.equal(found.to, '2027-03-31');
});

test('books opened with the balances at a year’s end show the year that follows', async () => {
  const zone: [RegExp, object[]] = [/^SELECT time_zone/, [{ timeZone: 'Pacific/Auckland' }]];
  const opened: [RegExp, object[]] = [/AS date, EXISTS/, [{ date: '2026-03-31', profit: false }]];
  const found = await yearRead([zone, opened], { now: new Date('2026-05-01T00:00:00Z') });
  assert.equal(found.to, '2027-03-31');
});

test('the file of a version marked final says who marked it instead of not final', () => {
  const report = { ...pack(net(atYearEnd)), final: false, closedThrough: null };
  assert.match(yearEndCsv(report), /not final: /);
  const marked = yearEndCsv(report, { day: '2027-05-01', by: 'Alex Example', takenBack: false });
  assert.doesNotMatch(marked, /not final/);
  assert.match(marked, /figures as marked final on 2027-05-01 by Alex Example/);
  const takenBack = yearEndCsv(report, { day: '2027-05-01', by: 'Alex Example', takenBack: true });
  assert.match(takenBack, /by Alex Example, since taken back/);
  assert.match(takenBack, /not final: /);
});
