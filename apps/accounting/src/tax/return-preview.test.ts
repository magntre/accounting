import assert from 'node:assert/strict';
import { test } from 'node:test';

import { newZealand } from '../countries/nz/index.ts';
import type { EarlierReturn } from '../countries/tax.ts';
import { unfiledPeriods } from './filed.ts';
import { leftOut, lessened, chosenPeriod, previewReturn, takenThrough, type Choice, type TakeableDue } from './return-preview.ts';
import type { Registration } from './settings.ts';

const found: Registration = {
  id: 'r',
  country: newZealand,
  balances: [{ startsOn: '1900-01-01', balanceMonth: 3 }],
  history: [
    {
      startsOn: '2027-04-01',
      registered: true,
      basis: 'payments',
      filingMonths: 6,
      cycleEndMonth: 3,
      balanceMonth: 3,
      rounding: 'per_line',
    },
  ],
};

const second = { start: '2027-10-01', end: '2028-03-31', due: '2028-05-07' };

const first: EarlierReturn = { currency: 'NZD', toPay: 100_000n, outputTax: 500_000n, carried: 0n };

let number = 0;

function due(code: string, date: string, gross: bigint, tax: bigint, supplyInfo: string | null = null): TakeableDue {
  const id = String(++number);
  return { id, posting: id, reverses: null, code, date, currency: 'NZD', net: gross - tax, tax, gross, supplyInfo };
}

function partPayment(): TakeableDue {
  const paid = newZealand.tax.paidInPart(
    [{ currency: 'NZD', gross: 115_000n, tax: 15_000n, dueGross: 0n, dueTax: 0n }],
    { minor: 40_000n, currency: 'NZD' },
  );
  assert.ok(Array.isArray(paid));
  return due('standard_sale', '2027-11-20', paid[0].gross, paid[0].tax);
}

const sale = due('standard_sale', '2027-10-15', 920_000n, 120_000n);
const exported = due('zero_sale', '2027-10-20', 230_000n, 0n);
const part = partPayment();
const credited = due('standard_sale', '2027-12-03', -57_500n, -7_500n);
const bought = due('standard_purchase', '2028-01-10', 460_000n, 60_000n, 'held');
const unheld = due('standard_purchase', '2028-01-11', 23_000n, 3_000n, 'not_held');
const late = due('standard_sale', '2027-09-29', 138_000n, 18_000n);
const unknown = due('standard_purchase', '2028-01-12', 11_500n, 1_500n);
const dues = [late, sale, exported, part, credited, bought, unheld, unknown];

function preview(given: TakeableDue[], original?: EarlierReturn, choices?: Choice[]) {
  const result = previewReturn(found, second, given, [{ end: '2027-09-30', figures: original }], choices);
  assert.ok('figures' in result);
  return result;
}

const advised = (result: ReturnType<typeof preview>) =>
  result.late.flatMap(({ items }) => items.map(({ advice, ground, included }) => [advice, ground, included]));

test('a six-month return worked by hand: sales, purchases, a credit, a part payment and a late item', () => {
  const result = preview(dues, first);
  assert.equal(part.tax, 5_217n);
  assert.deepEqual(result.figures.boxes, {
    '5': 1_270_500n,
    '6': 230_000n,
    '7': 1_040_500n,
    '8': 135_717n,
    '9': 0n,
    '10': 135_717n,
    '11': 460_000n,
    '12': 60_000n,
    '13': 0n,
    '14': 60_000n,
    '15': 75_717n,
  });
  assert.equal(result.figures.rounding, 0n);
  assert.deepEqual(result.current, [sale, exported, part, credited, bought]);
  assert.deepEqual(result.unclaimed, [unheld, unknown]);
  assert.deepEqual(result.late.map(({ period }) => period.end), ['2027-09-30']);
  assert.deepEqual(advised(result), [['include', 'small', true]]);
});

test('a late item left for amendment, too large to carry, or from a return with no figures stays out', () => {
  const without = (result: ReturnType<typeof preview>) => result.figures.boxes['5'];
  assert.equal(without(preview(dues, first, [{ periodEnd: '2027-09-30', include: false }])), 1_132_500n);
  const large = due('standard_sale', '2027-09-29', 1_840_000n, 240_000n);
  assert.deepEqual(advised(preview([large], first)), [['amend', 'material', false]]);
  assert.deepEqual(advised(preview([large], first, [{ periodEnd: '2027-09-30', include: true }])), [['amend', 'material', true]]);
  assert.deepEqual(advised(preview([late])), [['amend', 'no_figures', false]]);
});

test('input tax over two years old is taken only with a reason', () => {
  const old = due('standard_purchase', '2027-05-01', 11_500n, 1_500n, 'held');
  const muchLater = { start: '2029-10-01', end: '2030-03-31', due: '2030-05-07' };
  const filed = [{ end: '2027-09-30', figures: first }];
  for (const [choices, taken] of [
    [[{ periodEnd: '2027-09-30', include: true }], 0n],
    [[{ periodEnd: '2027-09-30', include: true, reason: 'mistake' }], 11_500n],
  ] as const) {
    const result = previewReturn(found, muchLater, [old], filed, choices);
    assert.ok('figures' in result);
    assert.equal(result.figures.boxes['11'], taken);
  }
});

test('each old item can have its own reason, and one without a reason stays out', () => {
  const one = { ...due('standard_purchase', '2027-05-01', 11_500n, 1_500n, 'held'), id: 'one' };
  const two = { ...due('standard_purchase', '2027-05-02', 23_000n, 3_000n, 'held'), id: 'two' };
  const muchLater = { start: '2029-10-01', end: '2030-03-31', due: '2030-05-07' };
  const result = previewReturn(found, muchLater, [one, two], [{ end: '2027-09-30', figures: first }], [
    { periodEnd: '2027-09-30', reasons: { two: 'price_dispute' } },
  ]);
  assert.ok('figures' in result);
  assert.deepEqual(advised(result), [['reason_needed', 'over_two_years', false], ['include', 'price_dispute', true]]);
  assert.equal(result.figures.boxes['11'], 23_000n);
  assert.ok('refused' in previewReturn(found, muchLater, [one, two], [{ end: '2027-09-30', figures: first }], [
    { periodEnd: '2027-09-30', reasons: { two: 'forgot' } },
  ]));
});

test('a late item is carried up to each limit and not beyond it', () => {
  const ground = (tax: bigint, outputTax: bigint) =>
    advised(preview([due('standard_sale', '2027-09-29', (tax * 23n) / 3n, tax)], { ...first, outputTax }))[0][1];
  assert.deepEqual(
    [ground(100_000n, 100n), ground(100_001n, 5_000_050n), ground(100_001n, 5_000_049n)],
    ['small', 'not_material', 'material'],
  );
  assert.deepEqual([ground(1_000_000n, 99_000_000n), ground(1_000_001n, 99_000_000n)], ['not_material', 'material']);
});

test('input tax exactly two years old needs no reason', () => {
  const old = due('standard_purchase', '2027-09-29', 11_500n, 1_500n, 'held');
  const twoYearsOn = { start: '2029-09-29', end: '2030-03-31', due: '2030-05-07' };
  const result = previewReturn(found, twoYearsOn, [old], [{ end: '2027-09-30', figures: first }]);
  assert.ok('figures' in result);
  assert.deepEqual([advised(result), result.figures.boxes['11']], [[['include', 'within_two_years', true]], 11_500n]);
});

test('a return takes dues up to its last day, none of an earlier period with no return, and nothing of an undone line', () => {
  const lastDay = due('standard_sale', '2028-03-31', 2_300n, 300n);
  const dayAfter = due('standard_sale', '2028-04-01', 4_600n, 600n);
  const result = previewReturn(found, second, [late, lastDay, dayAfter], []);
  assert.ok('figures' in result);
  assert.deepEqual([result.current, result.late, result.figures.boxes['5']], [[lastDay], [], 2_300n]);
  const undone = { ...due('standard_sale', '2027-09-29', -138_000n, -18_000n), reverses: late.posting };
  const gone = preview([late, undone], first);
  assert.deepEqual([gone.current, gone.late, gone.figures.boxes['5']], [[], [], 0n]);
  assert.equal(preview([undone], first).figures.boxes['5'], -138_000n);
});

test('the period asked for must end a taxable period, and the last ended one is shown by default', () => {
  assert.deepEqual(chosenPeriod(found, '2028-04-02'), second);
  assert.equal((chosenPeriod(found, '2027-05-01') as { end: string }).end, '2027-09-30');
  assert.deepEqual(chosenPeriod(found, '2028-04-02', '2028-03-31'), second);
  const inside = chosenPeriod(found, '2028-04-02', '2028-02-29');
  assert.equal('refused' in inside && inside.refused[0].code, 'period');
});

test('the periods to compare run from the first not recorded to the running one, newest first', () => {
  const ends = (filed: string[], today: string) => unfiledPeriods(found, filed.map((end) => ({ start: '', end })), today).map(({ end }) => end);
  assert.deepEqual(ends([], '2028-04-02'), ['2028-09-30', '2028-03-31', '2027-09-30']);
  assert.deepEqual(ends(['2027-09-30'], '2028-03-31'), ['2028-03-31']);
  assert.deepEqual(ends([], '2027-01-01'), []);
  assert.deepEqual(unfiledPeriods({ ...found, history: [] }, [], '2028-04-02'), []);
});

test('a reduction of tax not yet claimed goes into a return only with what it reduces', () => {
  const paid = due('standard_purchase', '2027-09-29', 11_500n, 1_500n, 'held');
  const less = { ...due('standard_purchase', '2027-11-02', -2_300n, -300n, 'held'), awaits: paid.id };
  const taken = (include: boolean) => {
    const result = preview([paid, less], first, [{ periodEnd: '2027-09-30', include }]);
    return [result.current.length, result.figures.boxes['11']];
  };
  assert.deepEqual(taken(true), [1, 9_200n]);
  assert.deepEqual(taken(false), [0, 0n]);
  const unheld = preview([{ ...paid, supplyInfo: 'not_held' }, { ...less, supplyInfo: 'not_held' }]);
  assert.deepEqual([unheld.unclaimed.length, unheld.figures.boxes['11']], [2, 0n]);
});

test('a reduction of tax not yet claimed is listed as part of what it reduces, and left out with it', () => {
  const unheld = (date: string, gross: bigint, tax: bigint) => ({ ...due('standard_purchase', date, gross, tax, 'not_held'), gross });
  const paid = unheld('2027-09-29', 11_500n, 1_500n);
  const less = { ...unheld('2027-09-30', -2_300n, -300n), awaits: paid.id };
  assert.deepEqual(lessened([paid, less]).map(({ id, gross, tax }) => [id, gross, tax]), [[paid.id, 9_200n, 1_200n]]);
  assert.deepEqual(lessened([paid, { ...unheld('2027-09-30', -11_500n, -1_500n), awaits: paid.id }]), []);
  assert.deepEqual(lessened([less]), [less]);
  const left = (include: boolean) => {
    const held = [paid, less].map((each) => ({ ...each, supplyInfo: 'held' }));
    const result = preview(held, first, [{ periodEnd: '2027-09-30', include }]);
    return leftOut(held, result).size;
  };
  assert.deepEqual([left(true), left(false), leftOut([paid, less], preview([paid, less], first)).size], [0, 2, 2]);
});

test('a refunded purchase answered as never claimed is listed with its minus amount, in no box', () => {
  const refunded = due('standard_purchase', '2028-01-11', -23_000n, -3_000n, 'not_held');
  const result = preview([refunded]);
  assert.deepEqual([lessened(result.unclaimed).map(({ tax }) => tax), result.figures.boxes['11']], [[-3_000n], 0n]);
});

test('a reversal in a later period does not empty the earlier one of what recording it would take', () => {
  const first_ = { start: '2027-04-01', end: '2027-09-30', due: '2027-10-28' };
  const bought = due('standard_sale', '2027-05-10', 11_500n, 1_500n);
  const undone = { ...due('standard_sale', '2027-11-10', -11_500n, -1_500n), reverses: bought.posting };
  const through = takenThrough(found, [first_, second], [bought, undone], []);
  assert.ok(Array.isArray(through));
  assert.deepEqual(through.map((dues) => dues.map(({ id }) => id)), [[bought.id], [undone.id]]);
});

test('a tax invoice that comes more than two years after the payment needs a reason in the return that claims it', () => {
  const older = { ...found, history: [{ ...found.history[0], startsOn: '2023-04-01' }] };
  const claimed = (paid: string, given?: string, documentDate?: string) => {
    const came = { ...due('standard_purchase', '2028-01-10', 23_000n, 3_000n, 'held'), belongs: paid, documentDate };
    const result = previewReturn(older, second, [came], [{ end: '2025-09-30' }], given ? [{ periodEnd: '2025-09-30', reason: given }] : []);
    assert.ok('figures' in result);
    return result;
  };
  const asked = claimed('2025-09-30');
  assert.deepEqual(asked.late.map(({ period }) => period.end), ['2025-09-30']);
  assert.deepEqual(advised(asked), [['reason_needed', 'over_two_years', false]]);
  assert.deepEqual([asked.current.length, asked.figures.boxes['11']], [0, 0n]);
  const given = claimed('2025-09-30', 'no_information');
  assert.deepEqual(advised(given), [['include', 'no_information', true]]);
  assert.equal(given.figures.boxes['11'], 23_000n);
  for (const within of [claimed('2025-10-01'), claimed('2027-09-30')]) {
    assert.deepEqual([within.late.length, within.current.length, within.figures.boxes['11']], [0, 1, 23_000n]);
  }
  assert.deepEqual(advised(claimed('2027-09-30', undefined, '2025-09-30')), [['reason_needed', 'over_two_years', false]]);
  const paidNow = claimed('2027-10-15', undefined, '2025-09-30');
  assert.deepEqual([paidNow.late.length, paidNow.current.length], [0, 1]);
  const came = { ...due('standard_purchase', '2028-01-10', 23_000n, 3_000n, 'held'), belongs: '2025-09-30' };
  for (const [history, end] of [[older.history, '2025-09-30'], [found.history, '2027-09-30']] as const) {
    const unfiled = previewReturn({ ...found, history: [...history] }, second, [came], []);
    assert.ok('figures' in unfiled);
    assert.deepEqual([unfiled.late.map(({ period }) => period.end), advised(unfiled)], [[end], [['reason_needed', 'over_two_years', false]]]);
  }
  const two = previewReturn(older, second, [came, { ...came, id: 'earlier', belongs: '2024-09-30' }], []);
  assert.ok('figures' in two);
  assert.deepEqual(two.late.map(({ period }) => period.end), ['2024-09-30', '2025-09-30']);
});
