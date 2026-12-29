import assert from 'node:assert/strict';
import test from 'node:test';
import { showComparison } from '../compare-commands.ts';
import { comparisonAnswer } from './answer.ts';
import { explain, type Candidate } from './causes.ts';
import type { Row } from '../history/read.ts';
import type { PlacedAccount } from '../reports/profit-and-loss.ts';
import type { Seen, What } from './reasons.ts';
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
  assert.equal(compared(mine, { '404': 200n, '469': 800n }).monthColumn, true);
});

test('differences that go both ways are not taken for a month column', () => {
  const mine = ours({ '200': -12000n, '404': 3000n, '469': 9000n });
  assert.equal(compared(mine, { '200': -15000n, '404': 200n, '469': 800n }).monthColumn, false);
  assert.equal(compared(mine, { '200': 1000n, '404': 200n, '469': 800n }).monthColumn, false);
  const four = ours({ '200': -12000n, '404': 3000n, '469': 9000n, '489': 700n });
  const smaller = { '200': -1000n, '404': 200n, '469': 800n, '489': 100n };
  assert.equal(compared(four, { ...smaller, '200': 1000n }).monthColumn, true);
  assert.equal(compared(four, { ...smaller, '200': 1000n, '404': 5000n }).monthColumn, false);
  assert.equal(compared(ours({ '200': -12000n, '404': 3000n }), { '200': -1000n, '404': 200n }).monthColumn, false);
});

test('a mapping is refused by name, and so is a code the chart does not have', () => {
  assert.ok(!('refused' in judgeCompareMapping(JSON.stringify({ code: 'Code', amount: 'Value', left: ['X9'] }))));
  const refusals: [object, RegExp][] = [
    [{ code: undefined }, /^code is/],
    [{ together: [['820']] }, /^together/],
    [{ together: [['820', '821'], ['821', '090']] }, /^together/],
    [{ left: 'X9' }, /^left is/],
    [{ left: [''] }, /^left is/],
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
    'income and expense are still smaller in the file on nearly every account',
  ]);
  assert.equal(said[6], 'bookings not in the ledger yet, and not counted: 2');
  assert.deepEqual(said.slice(1, 5), [
    '090 Bank: theirs 8540.00, ours 8770.00, difference 230.00',
    '  not explained: 230.00',
    'small differences: 1, together 0.03',
    '404 Bank fees: theirs 1.00, ours 1.03, difference 0.03',
  ]);
});

const seen = (what: What, code: string, amount: bigint, key?: string, of?: string, earlierYear = false): Seen => ({ what, code, amount, earlierYear, key, of });
const printed = (found: Comparison) => {
  const said: string[] = [];
  showComparison({ ...found, date: '2026-11-30', currency: 'NZD', waiting: 0 }, { say: (line: string) => said.push(line), warn: () => {} });
  return said.slice(1);
};

const books = [
  ['100', 'Cheque account', 'asset'],
  ['210', 'Joinery sales', 'income'],
  ['400', 'Timber', 'expense'],
  ['440', 'Bank fees', 'expense'],
  ['460', 'Vehicle costs', 'expense'],
  ['470', 'Insurance', 'expense'],
  ['480', 'Power', 'expense'],
  ['620', 'Customers', 'asset'],
  ['800', 'Suppliers', 'liability'],
  ['820', 'GST', 'liability'],
  ['825', 'GST pending', 'liability'],
  ['900', 'Owner', 'equity'],
  ['910', 'Drawings', 'equity'],
].map(([code, name, type]) => account(code, name, type));
books.find(({ code }) => code === '620')!.role = 'receivable';
books.find(({ code }) => code === '800')!.role = 'payable';

test('whole entries are taken off every account they touch, and what nobody can explain is left', () => {
  const ourFigures = ours({ '100': 7658161n, '210': -9688000n, '400': 2128000n, '440': 10000n, '460': 82000n, '470': 100n, '480': 100n, '620': 847500n, '800': -73500n, '820': -390921n, '910': 4200000n });
  const theirFigures = { '100': 7656661n, '210': -9518000n, '400': 2178002n, '440': 11500n, '460': 92000n, '470': 100n, '480': 100n, '620': 652000n, '800': -131000n, '820': -357923n, '910': 4190000n };
  const found = compareBalances(books, 'NZD', ourFigures, rows(theirFigures), mapping({ together: [['820', '825']], retained: '900' }), [
    seen('uncoded', '100', 1500n),
    seen('draft', '400', -30000n, 'glass', 'G-42'),
    seen('draft', '825', -4500n, 'glass', 'G-42'),
    seen('draft', '800', 34500n, 'glass', 'G-42'),
    seen('draft', '900', -30000n, 'old', 'G-41', true),
    seen('draft', '825', -4500n, 'old', 'G-41', true),
    seen('draft', '800', 34500n, 'old', 'G-41', true),
    seen('draft', '400', -50000n, 'mill', 'Mill M-88'),
    seen('draft', '825', -7500n, 'mill', 'Mill M-88'),
    seen('draft', '800', 57500n, 'mill', 'Mill M-88'),
    seen('missing', '620', 195500n, 's', 'invoice S-13'),
    seen('missing', '210', -170000n, 's', 'invoice S-13'),
    seen('missing', '825', -25500n, 's', 'invoice S-13'),
  ]) as Comparison;
  assert.deepEqual(printed(found), [
    'causes found: 3',
    '  draft bill Mill M-88 is not approved here: 500.00 on 400, 75.00 on 820 + 825, 575.00 on 800',
    '  bank lines not coded: 15.00 on 100, likely 15.00 on 440',
    '  invoice S-13 is not in the other system: 1955.00 on 620, 1700.00 on 210, 255.00 on 820 + 825',
    'left over:',
    '460 Vehicle costs: theirs 920.00, ours 820.00, difference -100.00',
    '  not explained: -100.00',
    '910 Drawings: theirs 41900.00, ours 42000.00, difference 100.00',
    '  not explained: 100.00',
    'small differences: 2, together 0.00',
    '400 Timber: theirs 21780.02, ours 21280.00, difference -500.02',
    '  left after the causes above: -0.02',
    '820 + 825 GST + GST pending: theirs -3579.23, ours -3909.21, difference -329.98',
    '  left after the causes above: 0.02',
    'nothing here explains 100.00 between 460 Vehicle costs and 910 Drawings: look for one entry on those two',
  ]);
});

test('our own extra invoice is named as perhaps theirs lacks it, when another difference hides it in what is owed', () => {
  const sale = (key: string) => [
    seen('missing', '620', 46000n, key, `invoice ${key}`),
    seen('missing', '210', -40000n, key, `invoice ${key}`),
    seen('missing', '825', -6000n, key, `invoice ${key}`),
  ];
  const booked = ours({ '100': 230000n, '620': -184000n, '210': -40000n, '825': -6000n });
  const found = (given: Seen[]) => printed(compareBalances(books, 'NZD', booked, rows({}), mapping(), given) as Comparison);
  assert.deepEqual(found(sale('S-9')).slice(0, 2), [
    'causes found: 1',
    '  invoice S-9 may not be in the other system: 460.00 on 620, 400.00 on 210, 60.00 on 825',
  ]);
  assert.equal(found(sale('S-9')).at(-1), '  not explained: -2300.00');
  const unnamed = (at: Record<string, bigint>, given = sale('S-9')) =>
    assert.ok(!printed(compareBalances(books, 'NZD', ours(at), rows({}), mapping(), given) as Comparison).some((said) => said.includes('may not be')));
  unnamed({ '100': 230000n, '620': -184000n, '210': -40000n, '825': -6000n }, [...sale('S-9'), ...sale('S-10')]);
  unnamed({ '210': -40000n, '440': 40000n });
  unnamed({ '100': 190000n, '620': -184000n, '825': -6000n });
  const split = [seen('missing', '620', 50000n, 'x', 'invoice X'), seen('missing', '210', -40000n, 'x', 'invoice X'), seen('missing', '440', -10000n, 'x', 'invoice X')];
  const twice = compareBalances(books, 'NZD', ours({ '100': 260000n, '210': -40000n, '440': -20000n, '620': -200000n }), rows({}), mapping(), split) as Comparison;
  assert.equal(printed(twice)[0], 'causes found: 1');
});

const net404 = (difference: bigint, given: Seen[]) => compareBalances(chart, 'NZD', ours({}), rows({ '404': -difference }), mapping({ retained: '960' }), given) as Comparison;

test('an entry is a cause only when it brings every account it touches closer, without going past agreement', () => {
  const waiting = (amount: bigint, key = 'a') => seen('unbooked', '404', amount, key, key);
  assert.equal(net404(100n, [waiting(100n)]).causes.length, 1);
  assert.equal(net404(100n, [waiting(106n)]).causes.length, 0);
  assert.equal(net404(100n, [waiting(105n)]).causes.length, 1);
  assert.equal(net404(100n, [waiting(-100n)]).causes.length, 0);
  assert.equal(net404(100n, [waiting(40n)]).differences[0]!.explained, 40n);
  assert.equal(net404(100n, [waiting(100n), seen('unbooked', '469', 100n, 'a', 'a')]).causes.length, 0);
  assert.deepEqual(printed(net404(100n, [waiting(40n)])).slice(1), [
    '  a is not in the ledger yet: 0.40 on 404',
    'left over:',
    '404 Bank fees: theirs -1.00, ours 0.00, difference 1.00',
    '  taken by the causes above: 0.40',
    '  not explained: 0.60',
  ]);
});

test('the entry that takes off most goes first, and two alike that only one difference can hold are both named', () => {
  const later = (amount: bigint, key: string) => seen('later', '404', amount, key, key);
  assert.deepEqual(net404(100n, [later(30n, 'a'), later(100n, 'b')]).causes.map(({ found }) => found.map(({ of }) => of)), [['b']]);
  assert.deepEqual(printed(net404(100n, [later(100n, 'a'), later(100n, 'b')]))[1], '  a or b was booked after this date: 1.00 on 404');
  const named = (difference: bigint, given: Seen[]) => net404(difference, given).causes.map(({ found }) => found.map(({ of }) => of));
  assert.deepEqual(named(200n, [later(100n, 'a'), later(100n, 'b')]), [['a'], ['b']]);
  assert.deepEqual(named(100n, [later(40n, 'a')]), [['a']]);
});

test('an open invoice or bill is taken as missing there only when it makes what is owed agree', () => {
  const missing = [seen('missing', '620', 100n, 'i', 'invoice 1'), seen('missing', '210', -100n, 'i', 'invoice 1')];
  const found = (owed: bigint) => compareBalances(books, 'NZD', ours({ '620': owed, '210': -owed }), rows({}), mapping(), missing) as Comparison;
  assert.equal(found(100n).causes.length, 1);
  assert.equal(found(250n).causes.length, 0);
});

test('a draft of theirs is named when an entry only here hides it in what is owed', () => {
  const draft = (key: string) => [seen('draft', '400', -5000n, key, key), seen('draft', '825', -750n, key, key), seen('draft', '800', 5750n, key, key)];
  const bill = [seen('missing', '440', 10000n, 'p', 'bill PF-7'), seen('missing', '825', 1500n, 'p', 'bill PF-7'), seen('missing', '800', -11500n, 'p', 'bill PF-7')];
  const found = (given: Seen[]) =>
    compareBalances(books, 'NZD', ours({ '440': 10000n, '825': 1500n, '800': -11500n }), rows({ '400': 5000n, '825': 750n, '800': -5750n }), mapping(), given) as Comparison;
  for (const given of [[...draft('KS-30'), ...bill], [...bill, ...draft('KS-30')]]) {
    assert.deepEqual(printed(found(given)), ['causes found: 2', '  draft bill KS-30 is not approved here: 50.00 on 400, 7.50 on 825, 57.50 on 800', '  bill PF-7 is not in the other system: 100.00 on 440, 15.00 on 825, 115.00 on 800']);
  }
  const either = found([...draft('KS-30'), ...draft('KS-31'), ...bill]);
  assert.deepEqual(either.causes.map(({ found: of }) => of.map(({ of: name }) => name)), [['KS-30', 'KS-31'], ['bill PF-7']]);
});

test('two entries that make a difference agree are taken before one that only comes near', () => {
  const later = (amount: bigint, key: string) => seen('later', '404', amount, key, key);
  const found = net404(100n, [later(70n, 'a'), later(60n, 'b'), later(40n, 'c')]);
  assert.deepEqual([found.causes.map(({ found: of }) => of.map(({ of: name }) => name)), found.differences], [[['b'], ['c']], []]);
});

test('an entry missing there that makes a difference agree goes before a draft that only comes near', () => {
  const found = net404(100n, [seen('draft', '404', 40n, 'd', 'd'), seen('missing', '404', 100n, 'm', 'm')]);
  assert.deepEqual(found.causes.map(({ what }) => what), ['missing']);
});

test('a pair is not named when its two parts cancel on an account that is still out', () => {
  const draft = (key: string, fees: bigint, other: bigint) => [seen('draft', '404', fees, key, key), seen('draft', '469', other, key, key)];
  const given = [...draft('x', 100n, 20n), ...draft('y', 50n, -20n)];
  const found = compareBalances(chart, 'NZD', ours({}), rows({ '404': -150n, '469': -50n }), mapping({ retained: '960' }), given) as Comparison;
  assert.deepEqual(found.causes.map(({ found: of }) => of.map(({ of: name }) => name)), [['x']]);
});

const named = ({ causes }: Comparison) => causes.map(({ found }) => found.map(({ of }) => of));

test('a pair may be out by a rounding and no more', () => {
  const later = (amount: bigint, key: string) => seen('later', '404', amount, key, key);
  const given = (amount: bigint) => named(net404(100n, [later(75n, 'a'), later(60n, 'b'), later(amount, 'c')]));
  assert.deepEqual([given(35n), given(34n)], [[['b'], ['c']], [['a']]]);
});

test('the search for pairs stops after so much looking and names none', () => {
  const beside = (what: Candidate['what'], amount: bigint, key: string): Candidate =>
    ({ what, key, of: key, parts: [{ line: '404', amount }, ...(key.length > 1 ? [{ line: key, amount: 1000n }] : [])] });
  const found = (each: number) => {
    const crowd = Array.from({ length: each }, (_, index) => [beside('draft', 60n, `d${index}`), beside('later', 40n, `m${index}`)]).flat();
    const pair = [beside('later', 70n, 'a'), beside('later', 60n, 'b'), beside('later', 40n, 'c')];
    return explain([...pair, ...crowd], new Map([['404', 100n]]), new Set(), new Set()).map(({ found }) => found.map(({ of }) => of));
  };
  assert.deepEqual(found(10), [['b'], ['c']]);
  assert.deepEqual(found(330), [['a']]);
});

test('an open invoice that can only settle what is owed is still looked at after other entries are taken', () => {
  const entry = (what: Candidate['what'], amount: bigint, key: string): Candidate => ({ what, key, of: key, parts: [{ line: '620', amount }] });
  const causes = explain([entry('later', 30n, 'a'), entry('later', 31n, 'b'), entry('missing', 39n, 'i')], new Map([['620', 100n]]), new Set(['620']), new Set());
  assert.deepEqual(causes.map(({ found }) => found[0]!.of), ['b', 'a', 'i']);
});

test('pairs on different accounts do not stand against each other', () => {
  const later = (code: string, amount: bigint, key: string) => seen('later', code, amount, key, key);
  const given = [...['404', '469'].flatMap((code) => [later(code, 70n, `${code}a`), later(code, 60n, `${code}b`), later(code, 40n, `${code}c`)])];
  const found = compareBalances(chart, 'NZD', ours({}), rows({ '404': -100n, '469': -100n }), mapping({ retained: '960' }), given) as Comparison;
  assert.deepEqual([named(found).flat().toSorted(), found.differences], [['404b', '404c', '469b', '469c'], []]);
});

test('two entries that are alike are named together when both make it agree', () => {
  const later = (amount: bigint, key: string) => seen('later', '404', amount, key, key);
  const found = net404(100n, [later(60n, 'c'), later(50n, 'a'), later(50n, 'b')]);
  assert.deepEqual([named(found).flat().toSorted(), found.differences], [['a', 'b'], []]);
});

test('when two different pairs would make it agree, none of the four is named', () => {
  const later = (amount: bigint, key: string) => seen('later', '404', amount, key, key);
  const found = net404(100n, [later(60n, 'x'), later(40n, 'y'), later(30n, 'p'), later(70n, 'q')]);
  assert.deepEqual([found.causes, found.differences.map(({ explained }) => explained)], [[], [0n]]);
});

test('a bank line not coded names no likely place when two accounts could be it', () => {
  const found = compareBalances(books, 'NZD', ours({ '100': 100n }), rows({ '440': 100n, '460': 100n }), mapping(), [seen('uncoded', '100', 100n)]) as Comparison;
  assert.equal(found.causes[0]!.likely, undefined);
  assert.equal(found.differences.length, 2);
});

test('a cause from an earlier year is taken off retained earnings on income and expense accounts only', () => {
  const earlier = (code: string) => seen('later', code, 100n, 'a', 'a', true);
  const found = compareBalances(chart, 'NZD', ours({}), rows({ '960': -100n, '090': -100n }), mapping({ retained: '960' }), [earlier('404'), seen('unbooked', '090', 100n, 'b', 'b', true)]) as Comparison;
  assert.deepEqual(found.causes.map(({ parts }) => parts), [[{ line: '960', amount: 100n, earlier: true }], [{ line: '090', amount: 100n }]]);
  assert.deepEqual(found.differences, []);
});

test('an amount is said to be earlier years\' profit only when all of it is', () => {
  const lines = [seen('later', '404', 100n, 'a', 'bill A', true), seen('later', '960', 50n, 'a', 'bill A')];
  const mixed = compareBalances(chart, 'NZD', ours({}), rows({ '960': -150n }), mapping({ retained: '960' }), lines) as Comparison;
  const reversed = compareBalances(chart, 'NZD', ours({}), rows({ '960': -150n }), mapping({ retained: '960' }), [...lines].reverse()) as Comparison;
  const whole = compareBalances(chart, 'NZD', ours({}), rows({ '960': -100n }), mapping({ retained: '960' }), [lines[0]!]) as Comparison;
  assert.deepEqual([mixed, reversed].map(({ causes }) => causes[0]!.parts), [[{ line: '960', amount: 150n }], [{ line: '960', amount: 150n }]]);
  assert.ok(printed(whole).includes("  bill A was booked after this date: 1.00 on 960 (as earlier years' profit)"), printed(whole).join('\n'));
  assert.equal(comparisonAnswer({ ...whole, date: '2026-11-30', currency: 'NZD', waiting: 0 }, new Map()).causes[0]!.on[0]!.earlier, true);
});

test('only a bank line not coded has a likely place', () => {
  const found = net404(100n, [seen('unbooked', '404', 100n, 'a', 'a')]);
  const other = compareBalances(chart, 'NZD', ours({}), rows({ '404': -100n, '469': 100n }), mapping({ retained: '960' }), [seen('unbooked', '404', 100n, 'a', 'a')]) as Comparison;
  assert.deepEqual([found.causes[0]!.likely, other.causes[0]!.likely, other.differences.map(({ code }) => code)], [undefined, undefined, ['469']]);
});

test('lines of one entry on one account are added up, and entries of two kinds are not named as alike', () => {
  const twice = net404(100n, [seen('draft', '404', 60n, 'd', 'd'), seen('draft', '404', 40n, 'd', 'd')]);
  assert.deepEqual(twice.causes.map(({ parts }) => parts), [[{ line: '404', amount: 100n }]]);
  const kinds = net404(100n, [seen('draft', '404', 100n, 'd', 'd'), seen('later', '404', 100n, 'l', 'l')]);
  assert.deepEqual(kinds.causes.map(({ found }) => found.map(({ of }) => of)), [['d']]);
});

test('causes are looked for even when nearly all differ, and a month column is guessed only for what they leave', () => {
  const mine = ours({ '200': -12000n, '404': 3000n, '469': 9000n });
  const theirs = { '200': -1000n, '404': 200n, '469': 800n };
  const given = (amount: bigint) => compareBalances(chart, 'NZD', mine, rows(theirs), mapping(), [seen('draft', '404', amount, 'd', 'd')]) as Comparison;
  assert.deepEqual([given(2800n).causes.length, given(2800n).monthColumn], [1, false]);
  assert.deepEqual([given(100n).causes.length, given(100n).monthColumn], [1, true]);
});

const out = (code: string, difference: bigint, given: Partial<Line> = {}): Line =>
  ({ code, name: code, theirs: 0n, ours: difference, foreign: false, explained: 0n, open: [], ...given });
const open = { of: 'invoice S-2 of 2027-05-10', link: { to: 'invoice' as const, id: 'i2' } };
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
    { ...document('bill', 'B-2', '575'), paidOn: '2027-06-01' },
  ]);
  assert.deepEqual([lines[0]!.open[0]!.paidOn, lines[1]!.open[0]!.paidOn], [undefined, '2027-06-01']);
  assert.deepEqual(lines.map(({ open }) => open.map(({ of }) => of)), [
    ['invoice S-1 of 2027-05-10', 'invoice S-2 of 2027-05-10'],
    ['bill B-2 of 2027-05-10'],
  ]);
  const drafted = [out('800', -575n, { explained: -500n })];
  assert.deepEqual(lines[1]!.open[0]!.link.to, 'bill');
  openOfTheSame(owing, 'NZD', drafted, [document('bill', 'B-1', '75')]);
  assert.deepEqual(drafted[0]!.open, []);
});

test('two accounts out by the same amount the other way, with no cause, are named together', () => {
  const pairs = (lines: Line[]) => otherWayRound(lines).map((pair) => pair.map(({ code }) => code));
  assert.deepEqual(pairs([out('404', -15n), out('469', -100n), out('820', 100n)]), [['469', '820']]);
  assert.deepEqual(pairs([out('469', -100n), out('820', -100n)]), []);
  assert.deepEqual(pairs([out('469', -100n), out('820', 100n), out('404', 100n)]), []);
  assert.deepEqual(pairs([out('469', -100n), out('820', 101n, { explained: 1n })]), []);
  assert.deepEqual(pairs([out('469', -100n), out('820', 100n, { open: [open] })]), [['469', '820']]);
});

test('unmatched codes are listed first and the open document under its account', () => {
  const said = printed({
    causes: [],
    differences: [out('610', 195500n, { open: [open] })],
    small: [],
    unmatched: [{ code: '6010', name: 'Charges', theirs: 1500n }],
    monthColumn: false,
  });
  assert.equal(said[0], 'no account of the chart for 6010 Charges: theirs 15.00');
  assert.equal(said.at(-1), '  open here for exactly that: invoice S-2 of 2027-05-10');
});

test('accounts held as one are named for each of them', () => {
  const found = compared(ours({ '820': -30000n }), {}, { together: [['820', '821']] });
  assert.equal(found.differences[0]!.name, 'GST + GST pending');
});

test('a held sale does not hide draft bills whose GST is on the same account', () => {
  const given = (what: Candidate['what'], key: string, parts: [string, bigint][]): Candidate =>
    ({ what, key, of: key, parts: parts.map(([line, amount]) => ({ line, amount })) });
  const held = given('held', '', [['1100', -23000n], ['4000', 21000n], ['2210', 2000n]]);
  const draft = (key: string, on: string, net: bigint) => given('draft', key, [[on, -net], ['2210', -net * 15n / 100n], ['2100', net * 115n / 100n]]);
  const found = (candidates: Candidate[], theirs: [string, bigint][]) => {
    const left = new Map(theirs.map(([line, amount]) => [line, -amount]));
    const causes = explain(candidates, left, new Set(['1100', '2100']), new Set(['4000', '5230']));
    return [causes.map(({ what, found, parts }) => `${what}${found[0]!.of} ${parts.map(({ line }) => line)}`).toSorted(), [...left].filter(([, amount]) => amount)];
  };
  const one: [string, bigint][] = [['1100', 23000n], ['4000', -21000n], ['2210', -1250n], ['5230', 5000n], ['2100', -5750n]];
  const named = [['draftd 5230,2210,2100', 'held 1100,4000,2210'], []];
  assert.deepEqual(found([held, draft('d', '5230', 5000n)], one), named);
  assert.deepEqual(found([draft('d', '5230', 5000n), held], one), named);
  assert.deepEqual(found([held], [['1100', 23000n], ['4000', -21000n], ['2210', -2000n]]), [['held 1100,4000,2210'], []]);
  const two: [string, bigint][] = [['1100', 23000n], ['4000', -21000n], ['2210', 2500n], ['5230', 30000n], ['2100', -34500n]];
  const both = [['drafta 5230,2210,2100', 'draftb 5230,2210,2100', 'held 1100,4000,2210'], []];
  assert.deepEqual(found([held, draft('a', '5230', 5000n), draft('b', '5230', 25000n)], two), both);
  const elsewhere: [string, bigint][] = [['1100', 23000n], ['4100', -21000n], ['4000', 0n], ['2210', -2000n]];
  assert.deepEqual(found([held], elsewhere), [['held 1100,2210'], [['4100', 21000n]]]);
  assert.deepEqual(found([held], [['1100', 0n], ['4000', -21000n]]), [[], [['4000', 21000n]]]);
});

test('a held sale is not taken first where that leaves more unexplained', () => {
  const only = (what: Candidate['what'], amount: bigint, key: string): Candidate => ({ what, key, of: key, parts: [{ line: '1100', amount }] });
  const causes = explain([only('held', -23000n, ''), only('later', -30000n, 'a')], new Map([['1100', -30000n]]), new Set(['1100']), new Set());
  assert.deepEqual(causes.map(({ what }) => what), ['later']);
});
