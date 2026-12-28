import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type Asset, assetYear, type AssetYear } from './assets.ts';

const tenThousand: Asset = {
  building: false,
  available: '2027-04-01',
  cost: 1_000_000n,
  method: 'diminishing_value',
  rate: '33',
  start: { claimBoost: false },
};
const boosted: Asset = { ...tenThousand, available: '2025-10-01', rate: '10', start: { claimBoost: true } };
const carried: Asset = {
  ...tenThousand,
  available: '2025-10-01',
  rate: '10',
  start: { at: '2027-03-31', taxValue: 684_000n, boostToDate: 200_000n },
};
const car: Asset = { ...tenThousand, cost: 3_000_000n, rate: '36' };

function year(asset: Asset, yearEnd: string): AssetYear {
  const result = assetYear(asset, yearEnd);
  assert.ok(!('refused' in result), JSON.stringify(result, (_, value) => (typeof value === 'bigint' ? `${value}` : value)));
  return result;
}

function figures(asset: Asset, yearEnd: string) {
  const { opening, boost, depreciation, closing } = year(asset, yearEnd);
  return [opening, boost, depreciation, closing];
}

function refusal(asset: Asset, yearEnd = '2028-03-31'): string | undefined {
  const result = assetYear(asset, yearEnd);
  return 'refused' in result ? `${result.refused[0].code} ${result.refused[0].column}` : undefined;
}

test('IR260, diminishing value: $10,000 at 33% gives 3,300, 2,211 and 1,481.37, which the guide prints whole', () => {
  assert.deepEqual(figures(tenThousand, '2028-03-31'), [1_000_000n, 0n, 330_000n, 670_000n]);
  assert.deepEqual(figures(tenThousand, '2029-03-31'), [670_000n, 0n, 221_100n, 448_900n]);
  assert.deepEqual(figures(tenThousand, '2030-03-31'), [448_900n, 0n, 148_137n, 300_763n]);
});

test('IR260, straight line: $10,000 at 24% gives 2,400 each year, and never more than the value left', () => {
  const asset: Asset = { ...tenThousand, method: 'straight_line', rate: '24' };
  assert.deepEqual(figures(asset, '2030-03-31'), [520_000n, 0n, 240_000n, 280_000n]);
  assert.deepEqual(figures(asset, '2032-03-31'), [40_000n, 0n, 40_000n, 0n]);
  assert.deepEqual(figures(asset, '2033-03-31'), [0n, 0n, 0n, 0n]);
});

test('IR260, part months count whole: $7,000 at 48% bought 27 January gives 840 to 31 March', () => {
  const register: Asset = { ...tenThousand, available: '2010-01-27', cost: 700_000n, rate: '48' };
  assert.equal(year(register, '2010-03-31').depreciation, 84_000n);
});

test('TIB Vol 37 No 7, example 1: Boost of 2,000 and six months of 10% on the other 8,000', () => {
  assert.deepEqual(figures(boosted, '2026-03-31'), [1_000_000n, 200_000n, 40_000n, 760_000n]);
  assert.deepEqual(figures(boosted, '2027-03-31'), [760_000n, 0n, 76_000n, 684_000n]);
  assert.equal(year(boosted, '2027-03-31').boostToDate, 200_000n);
});

test('TIB Vol 37 No 7, example 5: sold the next year for 9,000 recovers 1,400, with no depreciation that year', () => {
  const result = year({ ...boosted, disposal: { date: '2026-09-15', proceeds: 900_000n } }, '2027-03-31');
  assert.deepEqual([result.opening, result.depreciation, result.closing], [760_000n, 0n, 0n]);
  assert.deepEqual(result.sale, { taxValue: 760_000n, proceeds: 900_000n, recovered: 140_000n, gain: 0n, loss: 0n });
});

test('IR260, a car at 36% sold in its fourth year for 6,000 is a loss of 1,864.32 at full business use', () => {
  const result = year({ ...car, disposal: { date: '2030-04-01', proceeds: 600_000n } }, '2031-03-31');
  assert.equal(result.opening, 786_432n);
  assert.deepEqual(result.sale, { taxValue: 786_432n, proceeds: 600_000n, recovered: 0n, gain: 0n, loss: 186_432n });
});

test('a sale above cost recovers all that was claimed and the rest is gain', () => {
  const result = year({ ...tenThousand, disposal: { date: '2028-05-01', proceeds: 1_250_000n } }, '2029-03-31');
  assert.deepEqual(result.sale, { taxValue: 670_000n, proceeds: 1_250_000n, recovered: 330_000n, gain: 250_000n, loss: 0n });
});

test('a sale on the day the asset became available, and a straight line one, are worked out', () => {
  const sameDay = { ...tenThousand, disposal: { date: '2027-04-01', proceeds: 900_000n } };
  assert.equal(year(sameDay, '2028-03-31').sale?.loss, 100_000n);
  const straight: Asset = { ...tenThousand, method: 'straight_line', rate: '24' };
  const result = year({ ...straight, disposal: { date: '2029-05-01', proceeds: 600_000n } }, '2030-03-31');
  assert.deepEqual(result.sale, { taxValue: 520_000n, proceeds: 600_000n, recovered: 80_000n, gain: 0n, loss: 0n });
});

test('with Boost, a sale above cost recovers Boost and depreciation, and straight line runs on the other 80%', () => {
  const sale = { date: '2026-09-15', proceeds: 1_100_000n };
  const sold = year({ ...boosted, disposal: sale }, '2027-03-31').sale;
  assert.deepEqual([sold?.recovered, sold?.gain], [240_000n, 100_000n]);
  assert.deepEqual(figures({ ...boosted, method: 'straight_line' }, '2027-03-31'), [760_000n, 0n, 80_000n, 680_000n]);
});

test('figures exactly at their limits are accepted', () => {
  const register = { at: '2027-03-31', taxValue: 800_000n, boostToDate: 200_000n };
  assert.equal(refusal({ ...carried, available: '2027-03-31', start: register }), undefined);
  assert.equal(refusal({ ...carried, start: { ...register, taxValue: 0n, boostToDate: 1_000_000n } }), undefined);
  const shed: Asset = { ...tenThousand, building: true, rate: '0', disposal: { date: '2027-08-01', proceeds: 1_000_000n } };
  assert.equal(year(shed, '2028-03-31').sale?.loss, 0n);
});

test('a brought over asset sold recovers what was claimed before and after it was brought over', () => {
  const result = year({ ...carried, disposal: { date: '2027-06-01', proceeds: 1_100_000n } }, '2028-03-31');
  assert.deepEqual(result.sale, { taxValue: 684_000n, proceeds: 1_100_000n, recovered: 316_000n, gain: 100_000n, loss: 0n });
});

test('an asset brought over carries on from its tax value, straight line on cost after Boost', () => {
  assert.deepEqual(figures(carried, '2028-03-31'), [684_000n, 0n, 68_400n, 615_600n]);
  assert.deepEqual(figures({ ...carried, method: 'straight_line' }, '2029-03-31'), [604_000n, 0n, 80_000n, 524_000n]);
  assert.equal(year(carried, '2028-03-31').boostToDate, 200_000n);
});

test('an asset not yet available, at a balance date of 30 June, is left at cost until the year it is', () => {
  const later: Asset = { ...tenThousand, available: '2027-07-10' };
  assert.deepEqual(figures(later, '2027-06-30'), [1_000_000n, 0n, 0n, 1_000_000n]);
  assert.equal(year(later, '2028-06-30').depreciation, 330_000n);
  assert.equal(year({ ...later, available: '2027-06-30' }, '2027-06-30').depreciation, 27_500n);
});

test('rounds half a cent down, a choice no guide states', () => {
  const small: Asset = { ...tenThousand, cost: 101n, rate: '50' };
  assert.equal(year(small, '2028-03-31').depreciation, 50n);
  assert.equal(year({ ...small, cost: 103n }, '2028-03-31').depreciation, 51n);
  assert.equal(year({ ...small, cost: 169n, rate: '30' }, '2028-03-31').depreciation, 51n);
});

test('private use, Boost sold in its first year and a building sold are refused, not guessed', () => {
  const sale = { date: '2026-02-01', proceeds: 900_000n };
  assert.equal(refusal({ ...tenThousand, businessUse: '85' }), 'private_use businessUse');
  assert.equal(refusal({ ...tenThousand, businessUse: '100.00' }), undefined);
  assert.equal(refusal({ ...boosted, disposal: sale }, '2026-03-31'), 'boost_sold_first_year undefined');
  assert.equal(refusal({ ...tenThousand, building: true, disposal: { ...sale, date: '2027-08-01' } }), 'building_sale undefined');
  const shed: Asset = { ...tenThousand, building: true, rate: '0' };
  assert.equal(refusal({ ...shed, disposal: { date: '2027-08-01', proceeds: 900_000n } }), 'building_loss undefined');
  assert.equal(year({ ...shed, disposal: { date: '2027-08-01', proceeds: 1_100_000n } }, '2028-03-31').sale?.gain, 100_000n);
});

test('Boost starts on 22 May 2025 itself', () => {
  assert.equal(year({ ...boosted, available: '2025-05-22' }, '2026-03-31').boost, 200_000n);
  assert.equal(refusal({ ...boosted, available: '2025-05-21' }), 'boost_too_early available');
});

test('a disposal after the year leaves the year as it was, and one in the year before is already gone', () => {
  const later = { ...tenThousand, disposal: { date: '2029-04-01', proceeds: 0n } };
  assert.deepEqual(figures(later, '2029-03-31'), [670_000n, 0n, 221_100n, 448_900n]);
  assert.equal(year(later, '2029-03-31').sale, undefined);
  const last = { ...tenThousand, disposal: { date: '2028-03-31', proceeds: 0n } };
  assert.equal(refusal(last, '2029-03-31'), 'disposed_earlier undefined');
});

test('input that does not hold together is refused by name and field', () => {
  const sale = { date: '2027-05-01', proceeds: 0n };
  const register = { at: '2027-03-31', taxValue: 684_000n, boostToDate: 200_000n };
  const cases: [Asset, string, string?][] = [
    [{ ...tenThousand, available: '2027-02-30' }, 'invalid_date available'],
    [{ ...tenThousand, disposal: { ...sale, date: '2027-13-01' } }, 'invalid_date disposal.date'],
    [{ ...tenThousand, rate: '100.01' }, 'invalid_rate rate'],
    [{ ...tenThousand, rate: '13.555' }, 'invalid_rate rate'],
    [{ ...tenThousand, businessUse: '' }, 'invalid_business_use businessUse'],
    [{ ...tenThousand, cost: 0n }, 'invalid_amount cost'],
    [{ ...tenThousand, cost: -1n }, 'invalid_amount cost'],
    [{ ...tenThousand, disposal: { ...sale, proceeds: -1n } }, 'invalid_amount disposal.proceeds'],
    [{ ...tenThousand, disposal: { ...sale, date: '2027-03-31' } }, 'disposed_before_available disposal.date'],
    [tenThousand, 'not_a_year_end yearEnd', '2028-03-30'],
    [carried, 'not_a_year_end start.at', '2028-06-30'],
    [carried, 'before_register yearEnd', '2027-03-31'],
    [{ ...carried, available: '2027-04-01' }, 'available_after_register available'],
    [{ ...carried, start: { ...register, taxValue: 800_001n } }, 'invalid_amount start.taxValue'],
    [{ ...carried, start: { ...register, taxValue: -1n } }, 'invalid_amount start.taxValue'],
    [{ ...carried, start: { ...register, boostToDate: -1n } }, 'invalid_amount start.boostToDate'],
    [{ ...carried, start: { ...register, boostToDate: 1_000_001n } }, 'invalid_amount start.boostToDate'],
    [{ ...carried, disposal: { ...sale, date: '2027-03-01' } }, 'disposed_earlier undefined'],
  ];
  for (const [asset, expected, yearEnd] of cases) assert.equal(refusal(asset, yearEnd), expected, expected);
});
