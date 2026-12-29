import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NewFixedAsset } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';
import { asNewAsset } from './asked.ts';
import { addAsset, removeAsset } from './register.ts';

const none = { withTenant: () => assert.fail('the database was not to be asked') } as unknown as Database;
const asset: NewFixedAsset = {
  id: '00000000-0000-4000-8000-000000000001', name: 'Saw', account: '160', building: false,
  bought: '2027-05-10', available: '2027-05-10', cost: '250000', method: 'diminishing_value', rate: '13.5', start: { claimBoost: true },
};
const asked = { by: { user: 'user' }, now: new Date() };

test('a request that cannot be an asset is refused before the database', async () => {
  const cases: [Partial<NewFixedAsset>, string][] = [
    [{ id: 'one' }, 'id'],
    [{ name: '' }, 'name'],
    [{ name: 'a'.repeat(101) }, 'name'],
    [{ accumulated: '160' }, 'same_account'],
    [{ bought: '2027-02-30' }, 'invalid_date'],
    [{ available: '2027-05-09' }, 'available_before_bought'],
    [{ method: 'pooled' as never }, 'method'],
    [{ rate: '13.556' }, 'invalid_rate'],
    [{ rate: '1e1' }, 'invalid_rate'],
    [{ rate: '' }, 'invalid_rate'],
    [{ rate: '100.5' }, 'invalid_rate'],
    [{ cost: '2500.00' }, 'invalid_amount'],
    [{ cost: '1'.repeat(16) }, 'invalid_amount'],
    [{ start: { at: '2027-03-31', taxValue: '-1', boostToDate: '0' } }, 'invalid_amount'],
    [{ start: { at: 'March', taxValue: '1', boostToDate: '0' } }, 'invalid_date'],
  ];
  for (const [change, code] of cases) {
    const done = await addAsset(none, 'tenant', { ...asset, ...change }, asked);
    assert.equal('refused' in done && done.refused[0]!.code, code, JSON.stringify(change));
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
