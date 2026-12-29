import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Database } from '../database/database.ts';
import { assetColumns, assetRow, importAssets } from './import.ts';

const fields = {
  name: ' Saw ', account: '1500', accumulated: '1510', building: '', bought: '2023-06-02', available: '2023-06-05', cost: '$42,000.00',
  method: 'diminishing_value', rate: '30', at: '2025-03-31', tax_value: '20580', boost_to_date: '',
};

test('a row is read with its amounts in the smallest unit', () => {
  assert.deepEqual(assetRow({ row: 2, fields }, 'NZD', 'id'), {
    row: 2,
    asset: {
      id: 'id', name: 'Saw', account: '1500', accumulated: '1510', building: false, bought: '2023-06-02', available: '2023-06-05', cost: '4200000',
      method: 'diminishing_value', rate: '30', start: { at: '2025-03-31', taxValue: '2058000', boostToDate: '0' },
    },
  });
  const plain = assetRow({ row: 3, fields: { ...fields, accumulated: '', building: 'yes', boost_to_date: '8400.5' } }, 'NZD', 'id');
  assert.ok('asset' in plain);
  assert.equal(plain.asset.building, true);
  assert.equal('accumulated' in plain.asset, false);
  assert.deepEqual(plain.asset.start, { at: '2025-03-31', taxValue: '2058000', boostToDate: '840050' });
});

test('the depreciation claimed to date is read when a file has it', () => {
  const read = assetRow({ row: 2, fields: { ...fields, claimed_to_date: '$12,000.50' } }, 'NZD', 'id');
  assert.ok('asset' in read && 'at' in read.asset.start);
  assert.equal(read.asset.start.claimedToDate, '1200050');
  const empty = assetRow({ row: 3, fields: { ...fields, claimed_to_date: '' } }, 'NZD', 'id');
  assert.ok('asset' in empty && 'at' in empty.asset.start);
  assert.equal('claimedToDate' in empty.asset.start, false);
  const wrong = assetRow({ row: 4, fields: { ...fields, claimed_to_date: 'all' } }, 'NZD', 'id');
  assert.ok('problem' in wrong);
  assert.equal(wrong.problem.column, 'claimed_to_date');
});

test('a field that cannot be read is named by row and column', () => {
  const cases: [Partial<typeof fields>, string][] = [
    [{ cost: '' }, 'cost'],
    [{ cost: '42.000,00' }, 'cost'],
    [{ cost: '1.005' }, 'cost'],
    [{ tax_value: 'nil' }, 'tax_value'],
    [{ boost_to_date: 'x' }, 'boost_to_date'],
    [{ building: 'Y' }, 'building'],
  ];
  for (const [change, column] of cases) {
    const read = assetRow({ row: 7, fields: { ...fields, ...change } }, 'NZD', 'id');
    assert.ok('problem' in read, column);
    assert.deepEqual([read.row, read.problem.column], [7, column]);
  }
});

test('a file that is not the list of assets is refused before the database', async () => {
  const none = { withTenant: () => assert.fail('the database was not to be asked') } as unknown as Database;
  const asked = { by: { user: 'user' }, now: new Date(), dryRun: false };
  for (const [file, code] of [['name,cost\n', 'bad_header'], [`${assetColumns.join()}\n`, 'nothing_to_add']]) {
    const done = await importAssets(none, 'tenant', Buffer.from(file!), asked);
    assert.equal('refused' in done && done.refused[0]!.code, code);
  }
});
