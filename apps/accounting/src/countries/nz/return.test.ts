import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Due, ReturnFigures } from '../tax.ts';
import { lateAdvice, returnFigures } from './return.ts';

const current = { start: '2027-10-01', end: '2028-03-31', due: '2028-05-07' };
const earlier = { currency: 'NZD', toPay: 100_000n, outputTax: 5_000_000n, carried: 0n };

function due(code: string, gross: bigint, tax = 0n, date = '2027-05-20', documentDate?: string): Due {
  return { code, currency: 'NZD', gross, tax, date, documentDate };
}

function figures(dues: Due[], before?: ReturnFigures) {
  const result = returnFigures(dues, before);
  assert.ok('boxes' in result);
  return result;
}

function advice(dues: Due[], original: typeof earlier | undefined = earlier, reason?: string) {
  const result = lateAdvice(dues, original, current, () => reason);
  assert.ok(Array.isArray(result));
  return result.map((each) => `${each.advice} ${each.ground}`);
}

test('GST Act s 20: the boxes are worked from gross totals, exempt and untaxed purchases in none', () => {
  const { boxes, toPay, rounding, warnings } = figures([
    due('standard_sale', 920_000n, 120_000n),
    due('zero_sale', 230_000n),
    due('standard_purchase', 460_000n, 60_000n),
    due('zero_purchase', 999n),
    due('exempt', 500n),
    due('outside', 700n),
  ]);
  assert.deepEqual(boxes, {
    '5': 1_150_000n,
    '6': 230_000n,
    '7': 920_000n,
    '8': 120_000n,
    '9': 0n,
    '10': 120_000n,
    '11': 460_000n,
    '12': 60_000n,
    '13': 0n,
    '14': 60_000n,
    '15': 60_000n,
  });
  assert.deepEqual([toPay, rounding, warnings], [60_000n, 0n, []]);
});

test('GST Act s 20(3)(a): tax paid to Customs is a credit, and the cents against the dues are reported', () => {
  const { boxes, toPay, rounding } = figures([
    due('standard_sale', 10n, 1n),
    due('standard_sale', 10n, 1n),
    due('standard_sale', 10n, 1n),
    due('import_tax', 4_500n, 4_500n),
  ]);
  assert.deepEqual([boxes['8'], boxes['13'], toPay, rounding], [4n, 4_500n, -4_496n, 1n]);
});

test('refunds above sales are shown as they stand, with a warning', () => {
  const { boxes, warnings } = figures([due('standard_sale', -34_500n, -4_500n), due('standard_purchase', -23n, -3n)]);
  assert.deepEqual([boxes['5'], boxes['8']], [-34_500n, -4_500n]);
  assert.deepEqual(warnings.map(({ code }) => code), ['negative-sales', 'negative-purchases']);
  assert.match(warnings[1]!.message, /box 11. Before you file, ask Inland Revenue, or your accountant/);
  assert.match(warnings[0].message, /ask Inland Revenue, or your accountant if you have one/);
  assert.equal(figures([due('standard_sale', -30n, -4n)]).boxes['8'], -4n);
});

test('TAA s 113: an amendment is worked on the boxes of the version before it', () => {
  const first = figures([due('standard_sale', 230_000n, 30_000n)]);
  const { boxes, rounding } = figures([due('standard_sale', 115_000n, 15_000n)], first);
  assert.deepEqual([boxes['5'], boxes['8'], boxes['15'], rounding], [345_000n, 45_000n, 45_000n, 0n]);
  const adjusted = figures([], { ...first, boxes: { ...first.boxes, '9': 500n, '15': 30_500n } });
  assert.deepEqual(['9', '10', '15'].map((box) => adjusted.boxes[box]), [500n, 30_500n, 30_500n]);
});

test('GST Act s 25(2)(b): tax given back on a supplier credit is box 9, added to what is owed', () => {
  const { boxes, toPay } = figures([due('standard_purchase', 115_000n, 15_000n), due('input_adjustment', 1_043n, 1_043n)]);
  assert.deepEqual(['8', '9', '10', '11', '12', '15'].map((box) => boxes[box]), [0n, 1_043n, 1_043n, 115_000n, 15_000n, -13_957n]);
  assert.equal(toPay, -13_957n);
});

test('TAA s 113A(3): $1,000 or less of omitted tax goes in the next return, counting what was carried', () => {
  assert.deepEqual(advice([due('standard_sale', 766_667n, 100_000n)]), ['include small']);
  assert.deepEqual(advice([due('standard_sale', 766_675n, 100_001n)], { ...earlier, outputTax: 0n }), ['amend material']);
  const two = due('standard_sale', 460_000n, 60_000n);
  assert.deepEqual(advice([two, two], { ...earlier, outputTax: 0n }), ['amend material', 'amend material']);
  const refund = due('standard_sale', -115n, -15n);
  assert.deepEqual(advice([due('standard_sale', 766_675n, 100_001n), refund], { ...earlier, outputTax: 0n }), [
    'amend material',
    'include correction',
  ]);
  const carried = { ...earlier, outputTax: 0n, carried: 90_000n };
  assert.deepEqual(advice([due('standard_purchase', -76_667n, -10_001n)], carried), ['amend material']);
});

test('TAA s 113A(3B), (4): more may go in up to the lower of $10,000 and 2% of the output tax', () => {
  assert.deepEqual(advice([due('standard_sale', 0n, 100_001n)]), ['amend material']);
  assert.deepEqual(advice([due('standard_sale', 0n, 800_000n)], { ...earlier, outputTax: 40_000_000n }), ['include not_material']);
  const large = { ...earlier, outputTax: 60_000_000n };
  assert.deepEqual(advice([due('standard_sale', 0n, 1_000_000n)], large), ['include not_material']);
  assert.deepEqual(advice([due('standard_sale', 0n, 1_000_001n)], large), ['amend material']);
});

test('TAA s 113A(1)(a): a return with a refund, or one we have no figures of, is amended', () => {
  const sale = due('standard_sale', 115n, 15n);
  assert.deepEqual(advice([sale], { ...earlier, toPay: -1n }), ['amend no_tax_to_pay']);
  assert.deepEqual(advice([sale], { ...earlier, toPay: 0n }), ['amend no_tax_to_pay']);
  const external = lateAdvice([sale], undefined, current);
  assert.ok(Array.isArray(external));
  assert.equal(external[0]!.ground, 'no_figures');
});

test('GST Act s 25(2)(b) and untaxed items: a refund of output tax and an item without tax go in', () => {
  assert.deepEqual(advice([due('standard_sale', -115n, -15n), due('zero_sale', 100n)]), ['include correction', 'include no_tax']);
});

test('GST Act s 20(3) proviso: unclaimed input tax within 2 years, or later for one of four reasons', () => {
  const inside = due('standard_purchase', 23_000n, 3_000n, '2025-10-01');
  const outside = due('standard_purchase', 23_000n, 3_000n, '2027-05-20', '2025-09-30');
  assert.deepEqual(advice([inside, outside]), ['include within_two_years', 'reason_needed over_two_years']);
  assert.deepEqual(advice([outside], earlier, 'mistake'), ['include mistake']);
  assert.ok('refused' in lateAdvice([outside], earlier, current, () => 'forgot'));
  const heldLate = { ...due('standard_purchase', 23_000n, 3_000n, '2027-05-20'), belongs: '2025-09-30' };
  assert.deepEqual(advice([heldLate]), ['reason_needed over_two_years']);
  const paidFirst = due('standard_purchase', 23_000n, 3_000n, '2025-09-30', '2027-05-20');
  assert.deepEqual(advice([paidFirst]), ['reason_needed over_two_years']);
  for (const [date, documentDate] of [['2025-09-30', '2027-05-20'], ['2027-05-20', '2025-09-30']]) {
    const grounds = ['2027-09-30', '2027-10-01'].map((start) => {
      const result = lateAdvice([due('standard_purchase', 23_000n, 3_000n, date, documentDate)], earlier, { ...current, start });
      assert.ok(Array.isArray(result));
      return result[0].ground;
    });
    assert.deepEqual(grounds, ['within_two_years', 'over_two_years']);
  }
});

test('a code the return does not know is refused', () => {
  assert.ok('refused' in returnFigures([due('reverse_charge', 1n)]));
  assert.ok('refused' in lateAdvice([due('reverse_charge', 1n)], earlier, current));
});

test('TAA s 113A: late items are advised from 23 March 2020 and refused before', () => {
  const from = (start: string) => lateAdvice([due('standard_sale', 115n, 15n)], earlier, { ...current, start });
  assert.ok(Array.isArray(from('2020-03-23')));
  assert.ok('refused' in from('2020-03-22'));
});

test('an amount or an earlier return in another currency is refused', () => {
  const sale = due('standard_sale', 115n, 15n);
  const foreign = { ...sale, currency: 'USD' };
  assert.ok('refused' in returnFigures([foreign]));
  assert.ok('refused' in returnFigures([sale], { ...figures([sale]), currency: 'USD' }));
  assert.ok('refused' in lateAdvice([foreign], earlier, current));
  assert.ok('refused' in lateAdvice([sale], { ...earlier, currency: 'USD' }, current));
});
