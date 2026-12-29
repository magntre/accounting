import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Account, FixedAsset } from '../../../../../libs/api/src/routes.ts';
import { ApiError } from '../api.ts';
import { addedWords, assetAccounts, assetProblem, assetView, removedWords, removeQuestion, requestIds, typedAsset, type AssetText } from './assets-view.ts';

const text: AssetText = {
  name: ' Delivery van ', account: '1500', accumulated: '', building: false, bought: '2025-06-02', available: '2025-06-05',
  cost: '12,000.50', method: 'diminishing_value', rate: ' 30 % ', brought: false, claimBoost: true, at: '2025-03-31', taxValue: 'x', boostToDate: 'x',
};

const id = '00000000-0000-4000-8000-000000000001';

test('a typed asset goes out in the smallest unit, without the fields of the other way in', () => {
  assert.deepEqual(typedAsset(id, text, 2), {
    id, name: 'Delivery van', account: '1500', building: false, bought: '2025-06-02', available: '2025-06-05',
    cost: '1200050', method: 'diminishing_value', rate: '30', start: { claimBoost: true },
  });
  const brought = typedAsset(id, { ...text, accumulated: '1510', brought: true, taxValue: '8000', boostToDate: ' ' }, 2);
  assert.ok(typeof brought !== 'string');
  assert.equal(brought.accumulated, '1510');
  assert.deepEqual(brought.start, { at: '2025-03-31', taxValue: '800000', boostToDate: '0' });
});

test('an amount that is not one is named, a negative one too', () => {
  const nothing = typedAsset(id, { ...text, cost: '0' }, 2);
  assert.equal(typeof nothing !== 'string' && nothing.cost, '0');
  assert.equal(typedAsset(id, { ...text, cost: '-5' }, 2), 'Write the cost as a number with at most 2 decimals.');
  assert.equal(typedAsset(id, { ...text, cost: '5.5' }, 0), 'Write the cost as a number with no decimals.');
  assert.equal(typedAsset(id, { ...text, brought: true }, 2), 'Write the tax value as a number with at most 2 decimals.');
  assert.equal(typedAsset(id, { ...text, brought: true, taxValue: '1' }, 2), 'Write the Investment Boost claimed as a number with at most 2 decimals.');
});

const asset: FixedAsset = {
  id, name: 'Delivery van', account: { code: '1500', name: 'Vehicles' }, building: false, bought: '2025-06-02', available: '2025-06-05',
  cost: { amount: '1200050', currency: 'NZD' }, method: 'straight_line', rate: '21', start: { claimBoost: false },
};

test('a listed asset says where it is, what it cost and how it is written down', () => {
  assert.deepEqual(assetView(asset, 2), {
    id, name: 'Delivery van', account: '1500 Vehicles', bought: '2 Jun 2025', available: '5 Jun 2025',
    cost: '12,000.50 NZD', method: 'Straight line at 21%', carried: '',
  });
  const brought = assetView(
    { ...asset, accumulated: { code: '1510', name: 'Vehicle depreciation' }, building: true, start: { at: '2025-03-31', taxValue: { amount: '800000', currency: 'NZD' }, boostToDate: { amount: '240000', currency: 'NZD' } } },
    2,
  );
  assert.equal(brought.account, '1500 Vehicles, depreciation on 1510 Vehicle depreciation, a building');
  assert.equal(brought.carried, 'Brought over at 31 Mar 2025 with a tax value of 8,000.00, after Investment Boost of 2,400.00');
  assert.equal(assetView({ ...asset, start: { claimBoost: true } }, 2).carried, 'Investment Boost claimed');
});

test('removing asks first, and both changes are said by name', () => {
  assert.equal(removeQuestion('Delivery van'), 'Remove Delivery van from the register? Nothing is booked. To have it back you add it again.');
  assert.deepEqual([addedWords('Delivery van'), removedWords('Delivery van')], ['Delivery van added.', 'Delivery van removed.']);
});

test('a refusal is said by its code', () => {
  const refused = (code: string, value?: string) => new ApiError(422, 'refused', '', [{ code, value }]);
  assert.equal(assetProblem(refused('account_unfit', '1000')), 'Account 1000 cannot hold an asset. Choose an asset account in use that is not a bank account and that the books use for nothing else.');
  assert.equal(assetProblem(refused('boost_too_early')), 'Investment Boost starts with assets first in use on 22 May 2025.');
  assert.equal(assetProblem(refused('something_new')), 'It was not saved.');
  assert.equal(assetProblem(new ApiError(0, 'offline', '')), 'The app is not answering. Check your connection.');
});

test('an unsent asset keeps its id until it is changed or taken', () => {
  let made = 0;
  const ids = requestIds(() => String(++made));
  assert.deepEqual([ids.of(text), ids.of({ ...text }), ids.of({ ...text, name: 'Trailer' })], ['1', '1', '2']);
  ids.sent();
  assert.equal(ids.of({ ...text, name: 'Trailer' }), '3');
});

test('only an asset account in use that the books use for nothing else is offered', () => {
  const account = (code: string, more: object = {}) => ({ code, type: 'asset', reserved: false, stopped: false, ...more }) as unknown as Account;
  const offered = assetAccounts([account('1500'), account('1000', { reserved: true }), account('1501', { stopped: true }), account('4000', { type: 'income' })]);
  assert.deepEqual(offered.map(({ code }) => code), ['1500']);
});
