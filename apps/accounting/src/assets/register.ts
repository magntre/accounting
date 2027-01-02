import { isDeepStrictEqual } from 'node:util';
import type { PoolClient } from 'pg';
import type { AssetUse, FixedAsset, FixedAssets, NewFixedAsset } from '../../../../libs/api/src/routes.ts';
import { lockPostings } from '../books/opening-balances.ts';
import type { Database } from '../database/database.ts';
import { dayAfter, isDate, today } from '../dates.ts';
import { refused, refusedAll, type Refusal, type Refused } from '../refusal.ts';
import { yearEnd } from '../reports/years.ts';
import { registration, type Registration } from '../tax/settings.ts';
import { record, type Actor } from '../users/events.ts';
import { bookedYears } from './booked.ts';

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const written = /^\d{1,15}$/;
const percentage = /^(100(\.0{1,2})?|\d{1,2}(\.\d{1,2})?)$/;
const mostAssets = 2000;

const stillThere = `NOT EXISTS (SELECT FROM fixed_asset_removals r WHERE r.tenant_id = f.tenant_id AND r.asset_id = f.id)`;

const selected = `SELECT f.id, f.name, f.building, f.bought::text, f.available::text, f.cost::text, f.currency, f.method, f.rate,
    f.claim_boost AS "claimBoost", f.carried_at::text AS at, f.tax_value::text AS "taxValue", f.boost_to_date::text AS "boostToDate",
    f.claimed_to_date::text AS "claimedToDate",
    (SELECT jsonb_object_agg(u.year_end, u.share) FROM (SELECT DISTINCT ON (year_end) year_end, share FROM fixed_asset_uses
       WHERE tenant_id = f.tenant_id AND asset_id = f.id ORDER BY year_end, version DESC) u) AS uses,
    a.code, a.name AS "accountName", c.code AS "accumulatedCode", c.name AS "accumulatedName", ${stillThere} AS there
  FROM fixed_assets f
  JOIN accounts a ON a.tenant_id = f.tenant_id AND a.id = f.account_id
  LEFT JOIN accounts c ON c.tenant_id = f.tenant_id AND c.id = f.accumulated_id`;

type Stored = {
  id: string; name: string; building: boolean; bought: string; available: string; cost: string; currency: string;
  method: FixedAsset['method']; rate: number; claimBoost: boolean; at: string | null; taxValue: string | null; boostToDate: string | null;
  claimedToDate: string | null; uses: Record<string, number> | null;
  code: string; accountName: string; accumulatedCode: string | null; accumulatedName: string | null; there: boolean;
};

const percent = (hundredths: number) => `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, '0')}`.replace(/\.?0+$/, '');

const percentages = (uses: Record<string, number>) => Object.fromEntries(Object.entries(uses).map(([yearEnd, share]) => [yearEnd, percent(share)]));

function shown({ id, name, building, bought, available, cost, currency, method, rate, claimBoost, at, taxValue, boostToDate, claimedToDate, uses, code, accountName, accumulatedCode, accumulatedName }: Stored): FixedAsset {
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
    start: at === null
      ? { claimBoost }
      : { at, taxValue: money(taxValue!), boostToDate: money(boostToDate!), ...(claimedToDate !== null && { claimedToDate: money(claimedToDate) }) },
    ...(uses !== null && { businessUse: percentages(uses) }),
  };
}

export async function assetsIn(client: PoolClient, tenant: string): Promise<FixedAsset[]> {
  const { rows } = await client.query<Stored>(`${selected} WHERE f.tenant_id = $1 AND ${stillThere} ORDER BY f.bought, f.added_at, f.id`, [tenant]);
  return rows.map(shown);
}

export async function fixedAssets(database: Database, tenant: string): Promise<FixedAssets> {
  return database.withTenant(tenant, async (client) => ({ assets: await assetsIn(client, tenant) }));
}

function refusedField(code: string, column: string, message: string) {
  return { code, column, message };
}

const notADate = (column: string) => refusedField('invalid_date', column, 'a date is not a calendar date');

function problem({ id, name, account, accumulated, bought, available, cost, method, rate, start }: NewFixedAsset) {
  if (!uuid.test(id)) return refusedField('id', 'id', 'the id of a new asset is a UUID');
  if (!name || [...name].length > 100 || /\p{Cc}/u.test(name)) return refusedField('name', 'name', 'give a name of at most 100 characters');
  if (account === accumulated) return refusedField('same_account', 'accumulated', 'accumulated depreciation is another account than the asset account');
  if (!isDate(bought)) return notADate('bought');
  if (!isDate(available)) return notADate('available');
  if (available < bought) return refusedField('available_before_bought', 'available', 'an asset is not available for use before it is bought');
  if (method !== 'diminishing_value' && method !== 'straight_line') return refusedField('method', 'method', 'the method is diminishing value or straight line');
  if (!percentage.test(rate)) return refusedField('invalid_rate', 'rate', 'the rate is a percentage from 0 to 100 with at most two decimals');
  const carried: [string, string | undefined][] = 'at' in start
    ? [['start.taxValue', start.taxValue], ['start.boostToDate', start.boostToDate], ['start.claimedToDate', start.claimedToDate ?? '0']]
    : [];
  const amounts = [['cost', cost], ...carried] as [string, string][];
  const wrong = amounts.find(([, amount]) => !written.test(amount));
  if (wrong) return refusedField('invalid_amount', wrong[0], 'an amount is a whole number of the smallest unit, of at most 15 digits');
  if ('at' in start && !isDate(start.at)) return notADate('start.at');
  return undefined;
}

async function sentBefore(client: PoolClient, tenant: string, asset: NewFixedAsset): Promise<FixedAsset | Refused | undefined> {
  const { rows } = await client.query<Stored>(`${selected} WHERE f.tenant_id = $1 AND f.id = $2`, [tenant, asset.id]);
  if (!rows.length) return undefined;
  const kept = shown(rows[0]!);
  const { account, accumulated, cost, start, businessUse, ...plain } = kept;
  const asSent = {
    ...plain,
    account: account.code,
    ...(accumulated && { accumulated: accumulated.code }),
    cost: cost.amount,
    start: 'at' in start
      ? { at: start.at, taxValue: start.taxValue.amount, boostToDate: start.boostToDate.amount, ...(start.claimedToDate && { claimedToDate: start.claimedToDate.amount }) }
      : start,
  };
  const amount = (sent: string) => String(BigInt(sent));
  const asStored = {
    ...asset,
    cost: amount(asset.cost),
    rate: percent(Math.round(Number(asset.rate) * 100)),
    start: 'at' in asset.start
      ? {
        at: asset.start.at,
        taxValue: amount(asset.start.taxValue),
        boostToDate: amount(asset.start.boostToDate),
        ...(asset.start.claimedToDate !== undefined && { claimedToDate: amount(asset.start.claimedToDate) }),
      }
      : asset.start,
  };
  const same = rows[0]!.there && isDeepStrictEqual(asSent, asStored);
  return same ? kept : refused({ code: 'id_used', message: 'this id belongs to another asset or to a removed one' });
}

function carriedOver({ start }: NewFixedAsset) {
  if (!('at' in start)) return undefined;
  const claimed = start.claimedToDate === undefined ? undefined : BigInt(start.claimedToDate);
  return { at: start.at, taxValue: BigInt(start.taxValue), boostToDate: BigInt(start.boostToDate), claimedToDate: claimed };
}

function yearProblem(asset: NewFixedAsset, { balances, country }: Registration): Refused | undefined {
  const carried = carriedOver(asset);
  if (carried && yearEnd(carried.at, balances) !== carried.at) return refused({ code: 'not_a_year_end', message: 'an asset is brought over at the end of a financial year', column: 'start.at' });
  const first = yearEnd(carried ? dayAfter(carried.at) : asset.available, balances);
  const start = carried ?? { claimBoost: 'claimBoost' in asset.start && asset.start.claimBoost };
  const worked = country.assets.year({ building: asset.building, available: asset.available, cost: BigInt(asset.cost), method: asset.method, rate: asset.rate, start }, [first]);
  return 'refused' in worked ? worked : undefined;
}

export async function asked(client: PoolClient, tenant: string): Promise<Registration | Refused> {
  const found = await registration(client, tenant);
  if ('refused' in found) return found;
  return found.balances.length ? found : refused({ code: 'no_balance_date', message: 'there is no balance date to find the financial year by' });
}

const codesOf = ({ account, accumulated }: NewFixedAsset) => [account, ...(accumulated === undefined ? [] : [accumulated])];

async function fitAccounts(client: PoolClient, tenant: string, codes: string[]) {
  const { rows } = await client.query<{ id: string; code: string; fit: boolean }>(
    `SELECT a.id, a.code, a.type = 'asset' AND a.role IS NULL AND a.stopped_at IS NULL
       AND NOT EXISTS (SELECT FROM bank_accounts b WHERE b.tenant_id = a.tenant_id AND b.account_id = a.id) AS fit
     FROM accounts a WHERE a.tenant_id = $1 AND a.code = ANY ($2) FOR NO KEY UPDATE`,
    [tenant, codes],
  );
  return new Map(rows.filter(({ fit }) => fit).map(({ code, id }) => [code, id]));
}

const unfitAccount = (code: string) => ({ code: 'account_unfit', message: 'an asset is kept on an asset account in use that has no role and is no bank account', value: code });

async function full(client: PoolClient, tenant: string, adding: number): Promise<Refused | undefined> {
  const { rows } = await client.query<{ count: number }>('SELECT count(*)::int AS count FROM fixed_assets WHERE tenant_id = $1', [tenant]);
  return rows[0]!.count + adding > mostAssets ? refused({ code: 'too_many_assets', message: `the register takes at most ${mostAssets} assets, removed ones counted` }) : undefined;
}

async function homeCurrency(client: PoolClient, tenant: string): Promise<string> {
  const { rows } = await client.query<{ currency: string }>('SELECT home_currency AS currency FROM books WHERE tenant_id = $1', [tenant]);
  return rows[0]!.currency;
}

async function store(client: PoolClient, tenant: string, asset: NewFixedAsset, accounts: Map<string, string>, currency: string, { by, now }: { by: Actor; now: Date }) {
  const carried = carriedOver(asset);
  const { start } = asset;
  await client.query(
    `INSERT INTO fixed_assets (tenant_id, id, name, account_id, accumulated_id, building, bought, available, cost, currency, method, rate,
       claim_boost, carried_at, tax_value, boost_to_date, claimed_to_date, added_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
    [tenant, asset.id, asset.name, accounts.get(asset.account), asset.accumulated === undefined ? null : accounts.get(asset.accumulated), asset.building,
      asset.bought, asset.available, asset.cost, currency, asset.method, Math.round(Number(asset.rate) * 100), 'claimBoost' in start && start.claimBoost,
      carried?.at ?? null, carried?.taxValue ?? null, carried?.boostToDate ?? null, carried?.claimedToDate ?? null, now],
  );
  await record(client, { tenant, at: now, by, action: 'asset_added', subject: asset.id });
}

export async function addAsset(database: Database, tenant: string, asset: NewFixedAsset, who: { by: Actor; now: Date }): Promise<FixedAsset | Refused> {
  const unfit = problem(asset);
  if (unfit) return refused(unfit);
  return database.withTenant(tenant, async (client) => {
    await client.query("SET LOCAL lock_timeout = '8s'");
    await lockPostings(client, tenant);
    const before = await sentBefore(client, tenant, asset);
    if (before) return before;
    const found = await asked(client, tenant);
    if ('refused' in found) return found;
    const year = yearProblem(asset, found);
    if (year) return year;
    const codes = codesOf(asset);
    const accounts = await fitAccounts(client, tenant, codes);
    const wrong = codes.find((code) => !accounts.has(code));
    if (wrong !== undefined) return refused(unfitAccount(wrong));
    const over = await full(client, tenant, 1);
    if (over) return over;
    await store(client, tenant, asset, accounts, await homeCurrency(client, tenant), who);
    const { rows } = await client.query<Stored>(`${selected} WHERE f.tenant_id = $1 AND f.id = $2`, [tenant, asset.id]);
    return shown(rows[0]!);
  });
}

const fileColumns: Record<string, string> = { 'start.at': 'at', 'start.taxValue': 'tax_value', 'start.boostToDate': 'boost_to_date', 'start.claimedToDate': 'claimed_to_date' };
type ReadRows = (currency: string) => ({ row: number } & ({ asset: NewFixedAsset } | { problem: Refusal }))[];

const likeness = (name: string, bought: string, cost: string) => JSON.stringify([name, bought, String(BigInt(cost))]);

async function registered(client: PoolClient, tenant: string): Promise<Set<string>> {
  const { rows } = await client.query<{ name: string; bought: string; cost: string }>(
    `SELECT f.name, f.bought::text, f.cost::text FROM fixed_assets f WHERE f.tenant_id = $1 AND ${stillThere}`,
    [tenant],
  );
  return new Set(rows.map(({ name, bought, cost }) => likeness(name, bought, cost)));
}

export async function addAssets(database: Database, tenant: string, read: ReadRows, { dryRun, ...who }: { by: Actor; now: Date; dryRun: boolean }): Promise<{ added: number } | Refused> {
  return database.withTenant(tenant, async (client) => {
    await client.query("SET LOCAL lock_timeout = '8s'");
    if (!dryRun) await lockPostings(client, tenant);
    const found = await asked(client, tenant);
    if ('refused' in found) return found;
    const currency = await homeCurrency(client, tenant);
    const rows = read(currency);
    const accounts = await fitAccounts(client, tenant, rows.flatMap((each) => ('asset' in each ? codesOf(each.asset) : [])));
    const held = await registered(client, tenant);
    const listed = new Set<string>();
    const problems = rows.flatMap((each): Refusal[] => {
      const at = (refusal: Refusal) => [{ ...refusal, ...(refusal.column && { column: fileColumns[refusal.column] ?? refusal.column }), row: each.row }];
      if ('problem' in each) return at(each.problem);
      const { asset } = each;
      const unfit = problem(asset);
      if (unfit) return at(unfit);
      const year = yearProblem(asset, found);
      if (year) return at(year.refused[0]!);
      const wrong = codesOf(asset).find((code) => !accounts.has(code));
      if (wrong !== undefined) return at(unfitAccount(wrong));
      const like = likeness(asset.name, asset.bought, asset.cost);
      if (held.has(like)) return at({ code: 'already_registered', message: 'the register has an asset with this name, date bought and cost', value: asset.name });
      if (listed.has(like)) return at({ code: 'listed_twice', message: 'another row has this name, date bought and cost: give each asset its own name', value: asset.name });
      listed.add(like);
      return [];
    });
    if (problems.length) return refusedAll(problems);
    const over = await full(client, tenant, rows.length);
    if (over) return over;
    if (!dryRun) {
      for (const each of rows) if ('asset' in each) await store(client, tenant, each.asset, accounts, currency, who);
    }
    return { added: rows.length };
  });
}

export async function removeAsset(database: Database, tenant: string, id: string, { by, now }: { by: Actor; now: Date }): Promise<{ changed: boolean } | Refused> {
  const missing = () => refused({ code: 'no_asset', message: 'there is no such asset in the register' });
  if (!uuid.test(id)) return missing();
  return database.withTenant(tenant, async (client) => {
    await client.query("SET LOCAL lock_timeout = '8s'");
    await lockPostings(client, tenant);
    const { rows } = await client.query('SELECT 1 FROM fixed_assets WHERE tenant_id = $1 AND id = $2', [tenant, id]);
    if (!rows.length) return missing();
    const [held] = await bookedYears(client, tenant, id);
    if (held) return refused({ code: 'year_booked', message: `take back the journal of the year to ${held} first`, value: held });
    const removal = await client.query('INSERT INTO fixed_asset_removals (tenant_id, asset_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [tenant, id]);
    if (!removal.rowCount) return { changed: false };
    await record(client, { tenant, at: now, by, action: 'asset_removed', subject: id });
    return { changed: true };
  });
}

function firstEnd({ available, start }: FixedAsset, { balances }: Pick<Registration, 'balances'>): string {
  return yearEnd('at' in start ? dayAfter(start.at) : available, balances);
}

export function yearsUpTo(asset: FixedAsset, last: string, { balances }: Pick<Registration, 'balances'>): string[] {
  const ends = [firstEnd(asset, { balances })];
  while (ends.at(-1)! < last) ends.push(yearEnd(dayAfter(ends.at(-1)!), balances));
  return ends;
}

export function worked(asset: FixedAsset, businessUse: Record<string, string>, ends: string[], { country }: Pick<Registration, 'country'>) {
  const { building, available, cost, method, rate, start } = asset;
  const from = 'at' in start
    ? { at: start.at, taxValue: BigInt(start.taxValue.amount), boostToDate: BigInt(start.boostToDate.amount), ...(start.claimedToDate && { claimedToDate: BigInt(start.claimedToDate.amount) }) }
    : start;
  return country.assets.year({ building, available, cost: BigInt(cost.amount), method, rate, businessUse, start: from }, ends);
}

function useProblem(asset: FixedAsset, businessUse: Record<string, string>, found: Registration): Refused | undefined {
  const last = Object.keys(businessUse).sort().at(-1)!;
  const year = worked(asset, businessUse, yearsUpTo(asset, last, found), found);
  return 'refused' in year ? year : undefined;
}

function heldBy(booked: string[], end: string, changesLaterYears: boolean): string | undefined {
  if (booked.includes(end)) return end;
  return changesLaterYears ? booked.find((year) => year > end) : undefined;
}

export async function setBusinessUse(database: Database, tenant: string, { id, yearEnd: end, share }: AssetUse, { by, now }: { by: Actor; now: Date }): Promise<FixedAsset | Refused> {
  const missing = () => refused({ code: 'no_asset', message: 'there is no such asset in the register' });
  if (!uuid.test(id)) return missing();
  if (!isDate(end)) return refused(notADate('yearEnd'));
  if (!percentage.test(share)) return refused({ code: 'invalid_business_use', column: 'share', message: 'the business use is a percentage from 0 to 100 with at most two decimals' });
  return database.withTenant(tenant, async (client) => {
    await client.query("SET LOCAL lock_timeout = '8s'");
    await lockPostings(client, tenant);
    const read = async () => (await client.query<Stored>(`${selected} WHERE f.tenant_id = $1 AND f.id = $2 AND ${stillThere}`, [tenant, id])).rows[0];
    const stored = await read();
    if (!stored) return missing();
    const found = await asked(client, tenant);
    if ('refused' in found) return found;
    const asset = shown(stored);
    const { rows } = await client.query<{ zone: string }>('SELECT time_zone AS zone FROM books WHERE tenant_id = $1', [tenant]);
    if (yearEnd(end, found.balances) !== end || end < firstEnd(asset, found) || end > yearEnd(today(rows[0]!.zone, now), found.balances)) {
      return refused({ code: 'not_a_year_of_the_asset', column: 'yearEnd', message: 'give the end of a financial year the asset was held in, up to the current one' });
    }
    const hundredths = Math.round(Number(share) * 100);
    const before = stored.uses?.[end] ?? 10_000;
    if (before === hundredths) return asset;
    const held = heldBy(await bookedYears(client, tenant, id), end, before === 0 || hundredths === 0);
    if (held) return refused({ code: 'year_booked', message: `take back the journal of the year to ${held} first`, value: held });
    const unfit = useProblem(asset, { ...asset.businessUse, [end]: percent(hundredths) }, found);
    if (unfit) return unfit;
    await client.query(
      `INSERT INTO fixed_asset_uses (tenant_id, asset_id, year_end, version, share, set_at)
       SELECT $1, $2, $3, coalesce(max(version), 0) + 1, $4, $5 FROM fixed_asset_uses WHERE tenant_id = $1 AND asset_id = $2 AND year_end = $3`,
      [tenant, id, end, hundredths, now],
    );
    await record(client, { tenant, at: now, by, action: 'asset_use_set', subject: id });
    return shown((await read())!);
  });
}
