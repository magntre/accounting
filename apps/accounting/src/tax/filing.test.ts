import assert from 'node:assert/strict';
import { test } from 'node:test';

import { newZealand } from '../countries/nz/index.ts';
import { nextToFile, periodToPreview } from './filed.ts';
import { judgePeriod } from './filing.ts';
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
const facts = { period: second, next: second, today: '2028-04-01', waiting: 0 };

test('a period is recorded once, in order, after it ended and with everything booked', () => {
  assert.equal(judgePeriod(facts), undefined);
  for (const [change, code] of [
    [{ today: '2028-03-31' }, 'period_open'],
    [{ period: first }, 'filed'],
    [{ next: first }, 'earlier_period'],
    [{ waiting: 1 }, 'unsettled'],
  ] as const) {
    assert.equal(judgePeriod({ ...facts, ...change })?.refused[0].code, code, code);
  }
});

test('the next return to record is the earliest period without one', () => {
  assert.deepEqual(nextToFile(found, []), first);
  assert.deepEqual(nextToFile(found, [first]), second);
  assert.deepEqual(nextToFile(found, [second]), first);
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
