import assert from 'node:assert/strict';
import { test } from 'node:test';

import { newZealand } from '../countries/nz/index.ts';
import { figuresOf, nextToFile, periodToPreview } from './filed.ts';
import { judgeFiledOn, judgePeriod, judgeRounding, roundingSides } from './filing.ts';
import { periodHolding } from './return-preview.ts';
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

const first = { start: '2027-04-01', end: '2027-09-30', due: '2027-10-28' };
const second = { start: '2027-10-01', end: '2028-03-31', due: '2028-05-07' };
const facts = { period: second, next: second, today: '2028-04-01', opening: '2027-03-31', waiting: 0 };

test('a period is recorded once, in order, after it ended, inside the books and with everything booked', () => {
  assert.equal(judgePeriod(facts), undefined);
  for (const [change, code] of [
    [{ today: '2028-03-31' }, 'period_open'],
    [{ period: first }, 'filed'],
    [{ next: first }, 'earlier_period'],
    [{ opening: '2027-10-01' }, 'incomplete'],
    [{ waiting: 1 }, 'unsettled'],
  ] as const) {
    assert.equal(judgePeriod({ ...facts, ...change })?.refused[0].code, code, code);
  }
});

test('a rounding over a cent a taxed line needs a note', () => {
  const dues = [{ tax: 130n }, { tax: -130n }, { tax: 0n }];
  const judged = (rounding: bigint, note?: string) =>
    judgeRounding({ rounding } as Parameters<typeof judgeRounding>[0], dues, note)?.refused[0].code;
  assert.deepEqual([judged(2n), judged(-2n), judged(3n), judged(-3n), judged(3n, 'checked')], [
    undefined,
    undefined,
    'rounding',
    'rounding',
    undefined,
  ]);
});

test('rounding up debits the difference and rounding down debits tax', () => {
  assert.deepEqual(roundingSides(2n, 'tax', 'difference'), ['difference', 'tax', 2n]);
  assert.deepEqual(roundingSides(-2n, 'tax', 'difference'), ['tax', 'difference', 2n]);
});

test('the date received is after the period ended and not ahead of today', () => {
  const judged = (filedOn: string) => judgeFiledOn(filedOn, '2028-03-31', '2028-04-20')?.refused[0].code;
  assert.deepEqual(['2028-03-31', '2028-04-01', '2028-04-20', '2028-04-21'].map(judged), [
    'filed_on',
    undefined,
    undefined,
    'filed_on',
  ]);
});

test('the next return to record is the earliest period without one', () => {
  assert.deepEqual(nextToFile(found, []), first);
  assert.deepEqual(nextToFile(found, [first]), second);
  assert.deepEqual(nextToFile(found, [second]), first);
});

test('a filed period carries the tax that later returns added for its dates', () => {
  const boxes = { '10': '500000', '15': '100000' };
  const returns = [
    { start: first.start, end: first.end, boxes },
    { start: second.start, end: second.end, boxes: null },
  ];
  const taken = [
    { date: '2027-09-29', code: 'standard_sale', tax: '18000' },
    { date: '2027-09-30', code: 'standard_purchase', tax: '1500' },
    { date: '2027-09-30', code: 'standard_purchase', tax: '-700' },
    { date: '2027-03-31', code: 'standard_sale', tax: '900' },
    { date: '2027-10-01', code: 'standard_sale', tax: '800' },
  ];
  assert.deepEqual(figuresOf(found, returns, taken), [
    {
      start: first.start,
      end: first.end,
      figures: { currency: 'NZD', toPay: 100_000n, outputTax: 500_000n, carried: 18_700n },
    },
    { start: second.start, end: second.end },
  ]);
});

test('a recorded period is not previewed: asked for none, the next to record is', () => {
  const filed = [{ start: '2027-04-01', end: '2027-09-30' }];
  const recorded = periodHolding(found, '2027-09-30');
  assert.ok(!('refused' in recorded));
  const bare = periodToPreview(found, recorded, filed, undefined);
  assert.ok(!('refused' in bare));
  assert.equal(bare.end, '2028-03-31');
  const asked = periodToPreview(found, recorded, filed, '2027-09-30');
  assert.ok('refused' in asked);
  assert.equal(asked.refused[0].code, 'filed');
});
