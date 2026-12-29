import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Asset } from '../countries/assets.ts';
import { assetYear } from '../countries/nz/assets.ts';
import { entriesOf, journalLines, type Booked, type Line, type Purpose } from './entries.ts';

const chosen: Record<Purpose, string> = { depreciation: 'dep', boost: 'boost', private: 'drawings', recovered: 'recovered', loss: 'loss', gain: 'gain' };
const march = (...years: number[]) => years.map((year) => `${year}-03-31`);

const caseA: Asset = { building: false, available: '2024-05-01', cost: 1_200_000n, method: 'diminishing_value', rate: '30', start: { at: '2025-03-31', taxValue: 588_235n, boostToDate: 0n } };
const caseB: Asset = { building: false, available: '2025-08-10', cost: 2_000_000n, method: 'diminishing_value', rate: '30', start: { claimBoost: true } };
const caseD: Asset = { building: false, available: '2025-10-10', cost: 1_000_000n, method: 'diminishing_value', rate: '40', start: { claimBoost: true }, businessUse: { '2026-03-31': '60', '2027-03-31': '50' } };

function booked(asset: Asset, yearEnds: string[]): Booked {
  const year = assetYear(asset, yearEnds);
  if ('refused' in year) assert.fail(year.refused[0]!.code);
  return { asset: 'vehicles', accumulated: 'accumulated', entries: entriesOf(asset.cost, year) };
}

const written = (lines: Line[]) => lines.map(({ account, side, amount }) => `${account} ${side} ${amount}`);

function journal(assets: Booked[], accounts: Partial<Record<Purpose, string>> = chosen) {
  const result = journalLines(assets, accounts);
  if ('missing' in result) assert.fail(`missing ${result.missing.join()}`);
  return written(result.lines);
}

test('a year of assets A, B and D is one journal with a line for each account', () => {
  const assets = [caseA, caseB, caseD].map((asset) => booked(asset, march(2026)));
  assert.deepEqual(journal(assets), [
    'dep debit 592470',
    'boost debit 520000',
    'drawings debit 144000',
    'accumulated credit 1256470',
  ]);
});

const soldFor = (proceeds: bigint) => journal([booked({ ...caseD, disposal: { date: '2027-06-01', proceeds } }, march(2026, 2027, 2028))]);

test('D sold below cost and above its tax value recovers part, the private part of it to drawings', () => {
  assert.deepEqual(soldFor(500_000n), ['drawings credit 53538', 'recovered credit 62462', 'accumulated debit 616000', 'vehicles credit 500000']);
});

test('D sold below its tax value is a loss, the private part of it to drawings', () => {
  assert.deepEqual(soldFor(300_000n), ['drawings debit 38769', 'loss debit 45231', 'accumulated debit 616000', 'vehicles credit 700000']);
});

test('D sold above cost recovers what was claimed and the Boost, and the rest is capital gain', () => {
  assert.deepEqual(soldFor(1_200_000n), ['drawings credit 192000', 'recovered credit 424000', 'gain credit 200000', 'accumulated debit 616000', 'vehicles debit 200000']);
});

test('with no accumulated depreciation account the lines go to the asset account', () => {
  const { accumulated: _, ...plain } = booked({ ...caseD, disposal: { date: '2027-06-01', proceeds: 500_000n } }, march(2026, 2027, 2028));
  assert.deepEqual(journal([plain]), ['drawings credit 53538', 'recovered credit 62462', 'vehicles debit 116000']);
});

test('an account is asked for only when its purpose has an amount', () => {
  assert.deepEqual(journal([booked(caseA, march(2026))], { depreciation: 'dep' }), ['dep debit 176470', 'accumulated credit 176470']);
  assert.deepEqual(journalLines([booked(caseD, march(2026))], { depreciation: 'dep' }), { missing: ['boost', 'private'] });
});
