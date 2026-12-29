import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NewFixedAsset } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';
import { asAssetUse, asNewAsset } from './asked.ts';
import { addAsset, removeAsset, setBusinessUse } from './register.ts';

const none = { withTenant: () => assert.fail('the database was not to be asked') } as unknown as Database;
const asset: NewFixedAsset = {
  id: '00000000-0000-4000-8000-000000000001', name: 'Saw', account: '160', building: false,
  bought: '2027-05-10', available: '2027-05-10', cost: '250000', method: 'diminishing_value', rate: '13.5', start: { claimBoost: true },
};
const asked = { by: { user: 'user' }, now: new Date() };

test('a request that cannot be an asset is refused before the database', async () => {
  const cases: [Partial<NewFixedAsset>, string, string][] = [
    [{ id: 'one' }, 'id', 'id'],
    [{ name: '' }, 'name', 'name'],
    [{ name: 'a'.repeat(101) }, 'name', 'name'],
    [{ accumulated: '160' }, 'same_account', 'accumulated'],
    [{ bought: '2027-02-30' }, 'invalid_date', 'bought'],
    [{ available: '2027-05-09' }, 'available_before_bought', 'available'],
    [{ method: 'pooled' as never }, 'method', 'method'],
    [{ rate: '13.556' }, 'invalid_rate', 'rate'],
    [{ rate: '1e1' }, 'invalid_rate', 'rate'],
    [{ rate: '' }, 'invalid_rate', 'rate'],
    [{ rate: '100.5' }, 'invalid_rate', 'rate'],
    [{ cost: '2500.00' }, 'invalid_amount', 'cost'],
    [{ cost: '1'.repeat(16) }, 'invalid_amount', 'cost'],
    [{ start: { at: '2027-03-31', taxValue: '-1', boostToDate: '0' } }, 'invalid_amount', 'start.taxValue'],
    [{ start: { at: 'March', taxValue: '1', boostToDate: '0' } }, 'invalid_date', 'start.at'],
    [{ start: { at: '2027-03-31', taxValue: '1', boostToDate: '0', claimedToDate: '1.00' } }, 'invalid_amount', 'start.claimedToDate'],
  ];
  for (const [change, code, column] of cases) {
    const done = await addAsset(none, 'tenant', { ...asset, ...change }, asked);
    assert.deepEqual('refused' in done && [done.refused[0]!.code, done.refused[0]!.column], [code, column], JSON.stringify(change));
  }
  const removed = await removeAsset(none, 'tenant', 'one', asked);
  assert.equal('refused' in removed && removed.refused[0]!.code, 'no_asset');
});

test('a body is read as a new asset or one brought over, and anything else is a bad request', () => {
  assert.deepEqual(asNewAsset({ ...asset, name: ' Saw ', more: 1 }), asset);
  const start = { at: '2027-03-31', taxValue: '100', boostToDate: '0' };
  assert.deepEqual(asNewAsset({ ...asset, accumulated: '161', start }), { ...asset, accumulated: '161', start });
  for (const body of [undefined, { ...asset, cost: 250000 }, { ...asset, building: 'no' }, { ...asset, start: {} }, { ...asset, start: { ...start, claimBoost: true } }]) {
    assert.throws(() => asNewAsset(body), { code: 'bad_request' });
  }
});

test('a business use that cannot be one is refused before the database', async () => {
  const use = { id: asset.id, yearEnd: '2028-03-31', share: '60' };
  assert.deepEqual(asAssetUse({ ...use, more: 1 }), use);
  for (const body of [undefined, { ...use, share: 60 }, { ...use, yearEnd: undefined }]) assert.throws(() => asAssetUse(body), { code: 'bad_request' });
  for (const [change, code] of [[{ id: 'one' }, 'no_asset'], [{ yearEnd: '2028-02-30' }, 'invalid_date'], [{ share: '100.5' }, 'invalid_business_use'], [{ share: '' }, 'invalid_business_use']] as const) {
    const done = await setBusinessUse(none, 'tenant', { ...use, ...change }, asked);
    assert.equal('refused' in done && done.refused[0]!.code, code, JSON.stringify(change));
  }
  assert.throws(() => asNewAsset({ ...asset, start: { claimBoost: true, claimedToDate: '0' } }), { code: 'bad_request' });
});
