import { isDeepStrictEqual } from 'node:util';
import type { PoolClient } from 'pg';
import type { FixedAsset, FixedAssets, NewFixedAsset } from '../../../../libs/api/src/routes.ts';
import { lockPostings } from '../books/opening-balances.ts';
import type { Database } from '../database/database.ts';
import { dayAfter, isDate } from '../dates.ts';
import { refused, type Refused } from '../refusal.ts';
import { yearEnd } from '../reports/years.ts';
import { registration } from '../tax/settings.ts';
import { record, type Actor } from '../users/events.ts';

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const written = /^\d{1,15}$/;
const percentage = /^(100(\.0{1,2})?|\d{1,2}(\.\d{1,2})?)$/;
const mostAssets = 2000;

const stillThere = `NOT EXISTS (SELECT FROM fixed_asset_removals r WHERE r.tenant_id = f.tenant_id AND r.asset_id = f.id)`;

const selected = `SELECT f.id, f.name, f.building, f.bought::text, f.available::text, f.cost::text, f.currency, f.method, f.rate,
    f.claim_boost AS "claimBoost", f.carried_at::text AS at, f.tax_value::text AS "taxValue", f.boost_to_date::text AS "boostToDate",
    a.code, a.name AS "accountName", c.code AS "accumulatedCode", c.name AS "accumulatedName", ${stillThere} AS there
  FROM fixed_assets f
  JOIN accounts a ON a.tenant_id = f.tenant_id AND a.id = f.account_id
  LEFT JOIN accounts c ON c.tenant_id = f.tenant_id AND c.id = f.accumulated_id`;

type Stored = {
  id: string; name: string; building: boolean; bought: string; available: string; cost: string; currency: string;
  method: FixedAsset['method']; rate: number; claimBoost: boolean; at: string | null; taxValue: string | null; boostToDate: string | null;
  code: string; accountName: string; accumulatedCode: string | null; accumulatedName: string | null; there: boolean;
};

const percent = (hundredths: number) => `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, '0')}`.replace(/\.?0+$/, '');

function shown({ id, name, building, bought, available, cost, currency, method, rate, claimBoost, at, taxValue, boostToDate, code, accountName, accumulatedCode, accumulatedName }: Stored): FixedAsset {
  const money = (amount: string) => ({ amount, currency });
  return {
    id,
    name,
    account: { code, name: accountName },
    ...(accumulatedCode !== null && { accumulated: { code: accumulatedCode, name: accumulatedName! } }),
    building,
    bought,
    available,
    cost: money(cost),
    method,
    rate: percent(rate),
    start: at === null ? { claimBoost } : { at, taxValue: money(taxValue!), boostToDate: money(boostToDate!) },
  };
}

export async function fixedAssets(database: Database, tenant: string): Promise<FixedAssets> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<Stored>(`${selected} WHERE f.tenant_id = $1 AND ${stillThere} ORDER BY f.bought, f.added_at, f.id`, [tenant]);
    return { assets: rows.map(shown) };
  });
}

function problem({ id, name, account, accumulated, bought, available, cost, method, rate, start }: NewFixedAsset) {
  if (!uuid.test(id)) return { code: 'id', message: 'the id of a new asset is a UUID' };
  if (!name || [...name].length > 100 || /\p{Cc}/u.test(name)) return { code: 'name', message: 'give a name of at most 100 characters' };
  if (account === accumulated) return { code: 'same_account', message: 'accumulated depreciation is another account than the asset account' };
  if (!isDate(bought) || !isDate(available)) return { code: 'invalid_date', message: 'a date is not a calendar date' };
  if (available < bought) return { code: 'available_before_bought', message: 'an asset is not available for use before it is bought' };
  if (method !== 'diminishing_value' && method !== 'straight_line') return { code: 'method', message: 'the method is diminishing value or straight line' };
  if (!percentage.test(rate)) return { code: 'invalid_rate', message: 'the rate is a percentage from 0 to 100 with at most two decimals' };
  const amounts = 'at' in start ? [cost, start.taxValue, start.boostToDate] : [cost];
  if (!amounts.every((amount) => written.test(amount))) return { code: 'invalid_amount', message: 'an amount is a whole number of the smallest unit, of at most 15 digits' };
  if ('at' in start && !isDate(start.at)) return { code: 'invalid_date', message: 'a date is not a calendar date' };
  return undefined;
}

async function sentBefore(client: PoolClient, tenant: string, asset: NewFixedAsset): Promise<FixedAsset | Refused | undefined> {
  const { rows } = await client.query<Stored>(`${selected} WHERE f.tenant_id = $1 AND f.id = $2`, [tenant, asset.id]);
  if (!rows.length) return undefined;
  const kept = shown(rows[0]!);
  const { account, accumulated, cost, start, ...plain } = kept;
  const asSent = {
    ...plain,
    account: account.code,
    ...(accumulated && { accumulated: accumulated.code }),
    cost: cost.amount,
    start: 'at' in start ? { at: start.at, taxValue: start.taxValue.amount, boostToDate: start.boostToDate.amount } : start,
  };
  const amount = (sent: string) => String(BigInt(sent));
  const asStored = {
    ...asset,
    cost: amount(asset.cost),
    rate: percent(Math.round(Number(asset.rate) * 100)),
    start: 'at' in asset.start ? { at: asset.start.at, taxValue: amount(asset.start.taxValue), boostToDate: amount(asset.start.boostToDate) } : asset.start,
  };
  const same = rows[0]!.there && isDeepStrictEqual(asSent, asStored);
  return same ? kept : refused({ code: 'id_used', message: 'this id belongs to another asset or to a removed one' });
}

export async function addAsset(database: Database, tenant: string, asset: NewFixedAsset, { by, now }: { by: Actor; now: Date }): Promise<FixedAsset | Refused> {
  const unfit = problem(asset);
  if (unfit) return refused(unfit);
  return database.withTenant(tenant, async (client) => {
    await client.query("SET LOCAL lock_timeout = '8s'");
    await lockPostings(client, tenant);
    const before = await sentBefore(client, tenant, asset);
    if (before) return before;
    const found = await registration(client, tenant);
    if ('refused' in found) return found;
    const { balances, country } = found;
    if (!balances.length) return refused({ code: 'no_balance_date', message: 'there is no balance date to find the financial year by' });
    const { start } = asset;
    const carried = 'at' in start ? { at: start.at, taxValue: BigInt(start.taxValue), boostToDate: BigInt(start.boostToDate) } : undefined;
    if (carried && yearEnd(carried.at, balances) !== carried.at) return refused({ code: 'not_a_year_end', message: 'an asset is brought over at the end of a financial year', column: 'start.at' });
    const first = yearEnd(carried ? dayAfter(carried.at) : asset.available, balances);
    const worked = country.assets.year({ building: asset.building, available: asset.available, cost: BigInt(asset.cost), method: asset.method, rate: asset.rate, start: carried ?? { claimBoost: 'claimBoost' in start && start.claimBoost } }, first);
    if ('refused' in worked) return worked;

    const codes = [asset.account, ...(asset.accumulated === undefined ? [] : [asset.accumulated])];
    const accounts = await client.query<{ id: string; code: string; fit: boolean }>(
      `SELECT a.id, a.code, a.type = 'asset' AND a.role IS NULL AND a.stopped_at IS NULL
         AND NOT EXISTS (SELECT FROM bank_accounts b WHERE b.tenant_id = a.tenant_id AND b.account_id = a.id) AS fit
       FROM accounts a WHERE a.tenant_id = $1 AND a.code = ANY ($2) FOR NO KEY UPDATE`,
      [tenant, codes],
    );
    const picked = codes.map((code) => accounts.rows.find((each) => each.code === code));
    const wrong = codes.find((_, index) => !picked[index]?.fit);
    if (wrong !== undefined) return refused({ code: 'account_unfit', message: 'an asset is kept on an asset account in use that has no role and is no bank account', value: wrong });
    const count = await client.query<{ count: number }>('SELECT count(*)::int AS count FROM fixed_assets WHERE tenant_id = $1', [tenant]);
    if (count.rows[0]!.count >= mostAssets) return refused({ code: 'too_many_assets', message: `the register takes at most ${mostAssets} assets, removed ones counted` });
    const books = await client.query<{ currency: string }>('SELECT home_currency AS currency FROM books WHERE tenant_id = $1', [tenant]);

    await client.query(
      `INSERT INTO fixed_assets (tenant_id, id, name, account_id, accumulated_id, building, bought, available, cost, currency, method, rate,
         claim_boost, carried_at, tax_value, boost_to_date, added_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
      [tenant, asset.id, asset.name, picked[0]!.id, picked[1]?.id ?? null, asset.building, asset.bought, asset.available, asset.cost, books.rows[0]!.currency,
        asset.method, Math.round(Number(asset.rate) * 100), 'claimBoost' in start && start.claimBoost,
        carried?.at ?? null, carried?.taxValue ?? null, carried?.boostToDate ?? null, now],
    );
    await record(client, { tenant, at: now, by, action: 'asset_added', subject: asset.id });
    const { rows } = await client.query<Stored>(`${selected} WHERE f.tenant_id = $1 AND f.id = $2`, [tenant, asset.id]);
    return shown(rows[0]!);
  });
}

export async function removeAsset(database: Database, tenant: string, id: string, { by, now }: { by: Actor; now: Date }): Promise<{ changed: boolean } | Refused> {
  const missing = () => refused({ code: 'no_asset', message: 'there is no such asset in the register' });
  if (!uuid.test(id)) return missing();
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query('SELECT 1 FROM fixed_assets WHERE tenant_id = $1 AND id = $2', [tenant, id]);
    if (!rows.length) return missing();
    const removal = await client.query('INSERT INTO fixed_asset_removals (tenant_id, asset_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [tenant, id]);
    if (!removal.rowCount) return { changed: false };
    await record(client, { tenant, at: now, by, action: 'asset_removed', subject: id });
    return { changed: true };
  });
}
