import type { AssetUse, NewFixedAsset } from '../../../../libs/api/src/routes.ts';
import { ApiError } from '../web/errors.ts';
import { text, type Params } from '../web/report-queries.ts';

function flag(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new ApiError('bad_request');
  return value;
}

export function asNewAsset(body: unknown): NewFixedAsset {
  const { id, name, account, accumulated, building, bought, available, cost, method, rate, start } = (body ?? {}) as Params;
  const given = (start ?? {}) as Params;
  const other = given.at === undefined ? given.claimedToDate : given.claimBoost;
  if (other !== undefined) throw new ApiError('bad_request');
  return {
    id: text(id),
    name: text(name).trim(),
    account: text(account),
    ...(accumulated !== undefined && { accumulated: text(accumulated) }),
    building: flag(building),
    bought: text(bought),
    available: text(available),
    cost: text(cost),
    method: text(method) as NewFixedAsset['method'],
    rate: text(rate),
    start: given.at === undefined
      ? { claimBoost: flag(given.claimBoost) }
      : {
        at: text(given.at),
        taxValue: text(given.taxValue),
        boostToDate: text(given.boostToDate),
        ...(given.claimedToDate !== undefined && { claimedToDate: text(given.claimedToDate) }),
      },
  };
}

export function asAssetUse(body: unknown): AssetUse {
  const { id, yearEnd, share } = (body ?? {}) as Params;
  return { id: text(id), yearEnd: text(yearEnd), share: text(share) };
}
