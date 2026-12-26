import assert from 'node:assert/strict';
import test from 'node:test';
import { showComparison } from '../compare-commands.ts';
import type { Row } from '../history/read.ts';
import type { PlacedAccount } from '../reports/profit-and-loss.ts';
import { judgeCompareMapping, type CompareMapping } from './mapping.ts';
import { compareBalances, openOfTheSame, otherWayRound, unknownCodes, type Comparison, type Line, type Open, type Ours } from './trial-balance.ts';

const account = (code: string, name: string, type: string) =>
  ({ id: code, code, name, type, ledgerAccount: `l${code}`, role: null, reportLine: null }) as unknown as PlacedAccount;
const chart = [
  account('090', 'Bank', 'asset'),
  account('200', 'Sales', 'income'),
  account('404', 'Bank fees', 'expense'),
  account('469', 'Rent', 'expense'),
  account('489', 'Phone', 'expense'),
  account('820', 'GST', 'liability'),
  account('821', 'GST pending', 'liability'),
  account('960', 'Retained earnings', 'equity'),
];
const net = (balances: Record<string, bigint>) => new Map(Object.entries(balances).map(([code, amount]) => [`l${code} NZD`, amount]));
const rows = (balances: Record<string, bigint>) =>
  Object.entries(balances).map(([code, amount]) => ({
    account: code,
    description: '',
    debit: amount > 0n ? amount : 0n,
    credit: amount < 0n ? -amount : 0n,
  })) as Row[];
const mapping = (given: object = {}) => judgeCompareMapping(JSON.stringify({ code: 'Code', amount: 'Value', ...given })) as CompareMapping;
const ours = (at: Record<string, bigint>, rest: Partial<Ours> = {}): Ours => ({ at: net(at), yearBefore: new Map(), unrealised: 0n, converted: [], ...rest });
const compared = (mine: Ours, theirs: Record<string, bigint>, given: object = {}) =>
  compareBalances(chart, 'NZD', mine, rows(theirs), mapping(given), []) as Comparison;
const figures = ({ differences }: Comparison) => differences.map(({ code, theirs, ours: mine }) => [code, theirs, mine]);

test('only the accounts that differ are listed, and an account on one side counts as zero on the other', () => {
  const found = compared(ours({ '090': 877000n, '200': -1200000n, '821': 0n }), { '090': 854000n, '200': -1200000n, '404': 23000n });
  assert.deepEqual(figures(found), [
    ['090', 854000n, 877000n],
    ['404', 23000n, 0n],
  ]);
  assert.deepEqual([found.small, found.unmatched, found.monthColumn], [[], [], false]);
});

test('five cents or less is listed apart, six is not', () => {
  const found = compared(ours({ '090': 105n, '404': 106n }), { '090': 100n, '404': 100n });
  assert.deepEqual(found.small.map(({ code }) => code), ['090']);
  assert.deepEqual(found.differences.map(({ code }) => code), ['404']);
  const below = compared(ours({ '090': 95n, '404': 94n }), { '090': 100n, '404': 100n });
  assert.deepEqual([below.small.map(({ code }) => code), below.differences.map(({ code }) => code)], [['090'], ['404']]);
});

test('accounts held as one compare as one, and their codes are matched through the list', () => {
  const given = { together: [['820', '821']], accounts: { 'G-1': '820' } };
  assert.deepEqual(figures(compared(ours({ '820': -30000n, '821': 7500n }), { 'G-1': -22500n }, given)), []);
});

test('a row of theirs matched to nothing is listed, and an account of ours not in the chart too', () => {
  const found = compared({ ...ours({}), at: new Map([['lost NZD', 500n]]) }, { '999': -500n });
  assert.deepEqual(found.unmatched, [{ code: '999', name: '', theirs: -500n }]);
  assert.deepEqual(figures(found), [[null, 0n, 500n]]);
});

test('income is for the financial year, and earlier profit is in retained earnings', () => {
  const mine = ours({ '090': 900n, '200': -1000n, '404': 100n }, { yearBefore: net({ '090': 400n, '200': -600n, '404': 200n }) });
  const theirs = { '090': 900n, '200': -400n, '404': -100n, '960': -400n };
  assert.deepEqual(figures(compared(mine, theirs, { retained: '960' })), []);
  const without = compareBalances(chart, 'NZD', mine, rows(theirs), mapping(), []);
  assert.equal('refused' in without && without.refused[0].code, 'no_retained');
  assert.match('refused' in without ? without.refused[0].message : '', /earlier years, -4\.00 with debits positive/);
});

test('an unrealised difference has a line of its own unless an account is named for it', () => {
  const mine = ours({ '090': 1100n, '200': -1000n }, { unrealised: 100n, converted: ['090'] });
  const theirs = { '090': 1100n, '200': -1000n, '404': -100n };
  assert.deepEqual(figures(compared(mine, theirs, { unrealised: '404' })), []);
  assert.deepEqual(figures(compared(mine, theirs)), [
    ['404', -100n, 0n],
    [null, 0n, -100n],
  ]);
  assert.equal(compared(mine, {}).differences[0].foreign, true);
});

test('nearly all income and expense differing is said to look like a month column', () => {
  const mine = ours({ '200': -12000n, '404': 3000n, '469': 9000n });
  assert.equal(compared(mine, { '200': -1000n, '404': 200n, '469': 800n }).monthColumn, true);
  assert.equal(compared(mine, { '200': -12000n, '404': 200n, '469': 800n }).monthColumn, false);
  assert.equal(compared(ours({ '200': -12000n }), { '200': -1000n }).monthColumn, false);
  const four = ours({ '200': -12000n, '404': 3000n, '469': 9000n, '489': 700n, '090': 100n });
  const theirs = { '200': -1000n, '404': 200n, '469': 800n, '489': 700n, '090': 100n };
  assert.equal(compared(four, theirs).monthColumn, true);
  assert.equal(compared(four, { ...theirs, '469': 9000n }).monthColumn, false);
});

test('a mapping is refused by name, and so is a code the chart does not have', () => {
  const refusals: [object, RegExp][] = [
    [{ code: undefined }, /^code is/],
    [{ together: [['820']] }, /^together/],
    [{ together: [['820', '821'], ['821', '090']] }, /^together/],
    [{ date: {} }, /^the mapping is an object/],
  ];
  for (const [given, message] of refusals) {
    const found = judgeCompareMapping(JSON.stringify({ code: 'Code', amount: 'Value', ...given }));
    assert.match('refused' in found ? found.refused[0].message : '', message);
  }
  const unknown = unknownCodes(chart, mapping({ retained: '961', accounts: { a: '090' } }));
  assert.deepEqual(unknown?.refused.map(({ value }) => value), ['961']);
  const grouped = unknownCodes(chart, mapping({ together: [['090', '962']] }));
  assert.deepEqual(grouped?.refused.map(({ value }) => value), ['962']);
  assert.deepEqual(unknownCodes(chart, mapping({ unrealised: '963' }))?.refused.map(({ value }) => value), ['963']);
});

test('the answer is the accounts that differ, then the small ones with their sum', () => {
  const said: string[] = [];
  const output = { say: (line: string) => said.push(line), warn: () => {} };
  const found = compared(ours({ '090': 877000n, '404': 103n }), { '090': 854000n, '404': 100n });
  showComparison({ ...found, date: '2027-05-31', currency: 'NZD', waiting: 0 }, output);
  showComparison({ ...found, differences: [], small: [], monthColumn: true, date: '2027-05-31', currency: 'NZD', waiting: 2 }, output);
  assert.deepEqual(said.slice(5, 8).map((line) => line.split(':')[0]), [
    'trial balance to 2027-05-31, NZD, debits positive, difference is ours less theirs',
    'bookings not in the ledger yet, and not counted',
    'income and expense differ on nearly every account',
  ]);
  assert.equal(said[6], 'bookings not in the ledger yet, and not counted: 2');
  assert.deepEqual(said.slice(1, 5), [
    '090 Bank: theirs 8540.00, ours 8770.00, difference 230.00',
    '  not explained: 230.00',
    'small differences: 1, together 0.03',
    '404 Bank fees: theirs 1.00, ours 1.03, difference 0.03',
  ]);
});

test('what is seen on an account adds to its difference, under the code it is compared as', () => {
  const seen = (what: 'uncoded' | 'later', code: string, amount: bigint, earlierYear = false) => ({ what, code, amount, earlierYear });
  const given = mapping({ together: [['820', '821']], retained: '960' });
  const found = compareBalances(
    chart,
    'NZD',
    ours({ '090': 877000n, '821': 100n }),
    rows({ '090': 854000n, '404': 23000n, '820': 700n, '960': -400n }),
    given,
    [
      seen('uncoded', '090', 22900n),
      seen('later', '820', -200n),
      seen('later', '821', -100n),
      seen('later', '404', 400n, true),
      seen('later', '469', -900n),
      seen('later', '090', 100n, true),
      seen('uncoded', '404', 0n),
    ],
  ) as Comparison;
  assert.deepEqual(found.differences.map(({ code, seen: reasons }) => [code, reasons]), [
    ['090', [{ what: 'uncoded', amount: 22900n }, { what: 'later', amount: 100n }]],
    ['404', [{ what: 'uncoded', amount: 0n }]],
    ['820 + 821', [{ what: 'later', amount: -300n }]],
    ['960', [{ what: 'later', amount: 400n }]],
  ]);
  const said: string[] = [];
  showComparison({ ...found, date: '2027-05-31', currency: 'NZD', waiting: 0 }, { say: (line: string) => said.push(line), warn: () => {} });
  assert.deepEqual(said.filter((line) => line.startsWith('  ')), [
    '  bank lines not coded: 229.00',
    '  entries booked after this date: 1.00',
    '  explained',
    '  not explained: -230.00',
    '  entries booked after this date: -3.00',
    '  seen, not explained: -3.00',
    '  entries booked after this date: 4.00',
    '  explained',
  ]);
});

const out = (code: string, difference: bigint, given: Partial<Line> = {}): Line =>
  ({ code, name: code, theirs: 0n, ours: difference, foreign: false, seen: [], open: [], ...given });
const document = (kind: Open['kind'], number: string, total: string, paid = '0', currency = 'NZD') =>
  ({ kind, number, date: '2027-05-10', currency, total, paid }) as Open;

test('what is owed and left unexplained names each open document of exactly that amount', () => {
  const owing = [account('610', 'Customers', 'asset'), account('800', 'Suppliers', 'liability')];
  owing[0]!.role = 'receivable';
  owing[1]!.role = 'payable';
  const lines = [out('610', 1955n), out('800', -575n)];
  openOfTheSame(owing, 'NZD', lines, [
    document('invoice', 'S-1', '2000', '45'),
    document('invoice', 'S-2', '1955'),
    document('invoice', 'S-3', '1955', '1'),
    document('invoice', 'S-4', '1955', '0', 'AUD'),
    document('bill', 'B-1', '75'),
    document('bill', 'B-2', '575'),
  ]);
  assert.deepEqual(lines.map(({ open }) => open), [
    ['invoice S-1 of 2027-05-10', 'invoice S-2 of 2027-05-10'],
    ['bill B-2 of 2027-05-10'],
  ]);
  const drafted = [out('800', -575n, { seen: [{ what: 'draft', amount: -500n }] })];
  openOfTheSame(owing, 'NZD', drafted, [document('bill', 'B-1', '75')]);
  assert.deepEqual(drafted[0]!.open, []);
});

test('two accounts out by the same amount the other way, with no reason seen, are named together', () => {
  const pairs = (lines: Line[]) => otherWayRound(lines).map((pair) => pair.map(({ code }) => code));
  assert.deepEqual(pairs([out('404', -15n), out('469', -100n), out('820', 100n)]), [['469', '820']]);
  assert.deepEqual(pairs([out('469', -100n), out('820', -100n)]), []);
  assert.deepEqual(pairs([out('469', -100n), out('820', 100n), out('404', 100n)]), []);
  assert.deepEqual(pairs([out('469', -100n), out('820', 100n, { seen: [{ what: 'later', amount: 1n }] })]), []);
  assert.deepEqual(pairs([out('469', -100n), out('820', 100n, { open: ['invoice S-2 of 2027-05-10'] })]), [['469', '820']]);
});

test('the output lists unmatched codes first, names each draft, the open document and the pair', () => {
  const said: string[] = [];
  showComparison(
    {
      differences: [
        out('469', -10000n),
        out('610', 195500n, { open: ['invoice S-2 of 2027-05-10'] }),
        out('800', 57500n, { seen: [{ what: 'draft', amount: 57500n, of: 'Mill M-1 of 2027-05-02' }] }),
        out('820', 10000n),
      ],
      small: [],
      unmatched: [{ code: '6010', name: 'Charges', theirs: 1500n }],
      monthColumn: false,
      date: '2027-05-31',
      currency: 'NZD',
      waiting: 0,
    },
    { say: (line: string) => said.push(line), warn: () => {} },
  );
  assert.equal(said[1], 'no account of the chart for 6010 Charges: theirs 15.00');
  assert.ok(said.includes('  draft bill not approved, Mill M-1 of 2027-05-02: 575.00'));
  assert.ok(said.includes('  open here for exactly that: invoice S-2 of 2027-05-10'));
  assert.equal(said.at(-1), 'nothing here explains 100.00 between 469 469 and 820 820: look for one entry on those two');
});

test('accounts held as one are named for each of them', () => {
  const found = compared(ours({ '820': -30000n }), {}, { together: [['820', '821']] });
  assert.equal(found.differences[0]!.name, 'GST + GST pending');
});

test('two draft bills on one account are two reasons', () => {
  const drafted = (of: string) => ({ what: 'draft' as const, code: '404', amount: -100n, earlierYear: false, of });
  const found = compareBalances(chart, 'NZD', ours({}), rows({ '404': 200n }), mapping(), [drafted('A 1'), drafted('B 2')]) as Comparison;
  assert.deepEqual(found.differences[0]!.seen.map(({ of }) => of), ['A 1', 'B 2']);
});
