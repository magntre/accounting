import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exit, type Services } from '../command.ts';
import { compareCommands, showReturnComparison } from '../compare-commands.ts';
import { returnBoxes, returnFigures } from '../countries/nz/return.ts';
import { differingBoxes, judgeBoxes, smallDifference, takenAndLeft, type ComparedReturn } from './gst-return.ts';
import { gstComparisonAnswer } from './answer.ts';

const judged = (text: string) => judgeBoxes(text, returnBoxes, 'NZD');

const due = (code: string, gross: bigint, tax: bigint) => ({ code, date: '2027-05-10', currency: 'NZD', gross, tax });

test('a box not typed is zero only where a return is left blank', () => {
  const typed = judged('5=11500.00, 11=575, 15=1425.00');
  assert.ok(typed instanceof Map);
  assert.deepEqual([...typed], [['5', 1_150_000n], ['11', 57_500n], ['15', 142_500n], ['6', 0n], ['9', 0n], ['13', 0n]]);
});

test('a refund is typed with a minus', () => {
  const typed = judged('5=0,11=115.00,15=-15.00');
  assert.ok(typed instanceof Map);
  assert.equal(typed.get('15'), -1500n);
});

test('boxes that cannot be read are refused by name', () => {
  for (const [text, message] of [
    ['5=1,11=1', /give box 15 too/],
    ['11=1', /give box 5, 15 too/],
    ['5=1,11=1,15=1,4=1', /no box 4/],
    ['5=1,5=1,11=1,15=1', /box 5 is given twice/],
    ['5=11,500.00,11=1,15=1', /thousands separator/],
    ['5=1.001,11=1,15=1', /each box is written/],
  ] as const) {
    const result = judged(text);
    assert.ok('refused' in result, text);
    assert.match(result.refused[0].message, message);
  }
});

test('only the boxes that differ are listed, in the order of the return', () => {
  const figures = returnFigures([due('standard_sale', 1_150_000n, 150_000n), due('standard_purchase', 57_500n, 7500n)]);
  const typed = judged('5=11500.00,11=460.00,15=1440.00,8=1500.00');
  assert.ok(!('refused' in figures) && typed instanceof Map);
  assert.deepEqual(differingBoxes(typed, figures.boxes, returnBoxes.all), [
    { box: '11', theirs: 46_000n, ours: 57_500n },
    { box: '15', theirs: 144_000n, ours: 142_500n },
  ]);
});

test('an earlier item counts only when the preview includes it', () => {
  const late = [{ items: [{ due: 'included', included: true }, { due: 'left', included: false }] }];
  assert.deepEqual(takenAndLeft(['current'], late), { items: ['current', 'included'], leftOut: ['left'] });
});

const compared: ComparedReturn = {
  period: { start: '2027-05-01', end: '2027-05-31', due: '2027-06-28' },
  currency: 'NZD',
  differences: [{ box: '11', theirs: 46_000n, ours: 57_500n }],
  items: [],
  leftOut: [],
  unclaimed: [],
  unfiled: 0,
  uncoded: 0,
  waiting: 0,
};

const shown = (result: ComparedReturn) => {
  const lines: string[] = [];
  showReturnComparison(result, { say: (line) => void lines.push(line), warn: () => assert.fail('nothing to warn of') });
  return lines;
};

test('a difference is shown with our items, without descriptions or names', () => {
  const item = { date: '2027-05-10', code: 'standard_purchase', gross: 57_500n, tax: 7500n, number: null, bankLineId: 'x', party: 'Invented Party', description: 'Invented words' };
  assert.deepEqual(shown({ ...compared, uncoded: 2, items: [item as unknown as ComparedReturn['items'][number]] }), [
    'GST return 2027-05-01 to 2027-05-31, NZD, difference is ours less theirs',
    'box 11: theirs 460.00, ours 575.00, difference 115.00',
    'bank lines to 2027-05-31 not coded yet, and not counted: 2',
    'in our boxes: 1',
    '  2027-05-10 standard_purchase 575.00, GST 75.00, bank line',
  ]);
});

test('a box out by five cents or less is set apart, and our items are not listed for it', () => {
  const item = { date: '2027-05-10', code: 'standard_purchase', gross: 11_500n, tax: 1500n, number: 'B-1', bankLineId: null };
  const items = [item as unknown as ComparedReturn['items'][number]];
  const close = [{ box: '15', theirs: 100n, ours: 105n }];
  assert.deepEqual(shown({ ...compared, differences: close, items }).slice(1), [
    'small differences: 1',
    'box 15: theirs 1.00, ours 1.05, difference 0.05',
  ]);
  assert.equal(shown({ ...compared, differences: [{ box: '15', theirs: 100n, ours: 94n }], items }).at(-2), 'in our boxes: 1');
});

test('boxes that agree list only what our boxes leave out', () => {
  const item = { date: '2027-05-10', code: 'standard_purchase', gross: 11_500n, tax: 1500n, number: 'B-1', bankLineId: null };
  const items = [item as unknown as ComparedReturn['items'][number]];
  assert.deepEqual(shown({ ...compared, differences: [], items, unclaimed: items }).slice(1), [
    'the boxes you gave agree',
    'purchases with GST not claimed for want of supply information: 1',
    '  2027-05-10 standard_purchase 115.00, GST 15.00, B-1',
  ]);
});

test('what our boxes leave out is counted and listed', () => {
  const item = { date: '2027-04-10', code: 'standard_sale', gross: 23_000n, tax: 3000n, number: null, bankLineId: null };
  const leftOut = [item as unknown as ComparedReturn['items'][number]];
  assert.deepEqual(shown({ ...compared, differences: [], waiting: 1, unfiled: 3, leftOut }).slice(1), [
    'the boxes you gave agree',
    'bookings not in the ledger yet, and not counted: 1',
    'entries before 2027-05-01 in no recorded return, and not counted: 3',
    'earlier items not in our boxes: 1',
    '  2027-04-10 standard_sale 230.00, GST 30.00, journal',
  ]);
});

test('the command ends by whether the boxes differ, and refuses a date before it reads anything', async () => {
  const quiet = { say() {}, warn() {} };
  assert.equal(showReturnComparison(compared, quiet), exit.differs);
  assert.equal(showReturnComparison({ ...compared, differences: [] }, quiet), exit.done);
  const values = { tenant: 'x', 'period-end': '31 May 2027', boxes: '5=0,11=0,15=0' };
  const untouched = {} as Services;
  assert.equal(await compareCommands['compare gst-return'].act(untouched, values, quiet, {} as never, {}), exit.refusedInput);
});

test('the page is answered in minor units, and lists our items only for a box out by more than five cents', () => {
  assert.ok(smallDifference({ box: '15', theirs: 100n, ours: 95n }));
  assert.ok(!smallDifference({ box: '15', theirs: 100n, ours: 106n }));
  const item = { id: 'a', date: '2027-05-10', code: 'standard_sale', currency: 'NZD', net: 10_000n, tax: 1500n, gross: 11_500n, bankLineId: null, description: 'Invented words', documentId: null };
  const items = [item as unknown as ComparedReturn['items'][number]];
  const money = (amount: string) => ({ amount, currency: 'NZD' });
  const answer = gstComparisonAnswer({ ...compared, items, leftOut: items, unfiled: 1, uncoded: 2, waiting: 3 });
  assert.deepEqual([answer.period, answer.currency, answer.unfiled, answer.uncoded, answer.waiting, answer.unclaimed], [compared.period, 'NZD', 1, 2, 3, []]);
  assert.deepEqual(gstComparisonAnswer({ ...compared, unclaimed: items }).unclaimed.map(({ id }) => id), ['a']);
  assert.deepEqual(answer.differences, [{ box: '11', theirs: '46000', ours: '57500', small: false }]);
  assert.equal(answer.decimals, 2);
  assert.deepEqual(answer.items, [{ id: 'a', date: '2027-05-10', code: 'standard_sale', net: money('10000'), tax: money('1500'), gross: money('11500'), bankLineId: null, description: 'Invented words', document: null }]);
  const close = gstComparisonAnswer({ ...compared, differences: [{ box: '15', theirs: 100n, ours: 105n }], items, leftOut: items });
  assert.deepEqual([close.differences[0]!.small, close.items, close.leftOut.length], [true, [], 1]);
});
