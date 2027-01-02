import type { PoolClient } from 'pg';
import { bookingDay, type Late } from '../books/first-open-day.ts';
import { journalIn, journalKey, type Journal } from '../books/journal.ts';
import { lockPostings } from '../books/opening-balances.ts';
import type { Database } from '../database/database.ts';
import { isDate } from '../dates.ts';
import { formatAmount } from '../money.ts';
import { refused, refusedAll, type Refused } from '../refusal.ts';
import { yearEnd } from '../reports/years.ts';
import type { Registration } from '../tax/settings.ts';
import type { Actor } from '../users/events.ts';
import { standing } from './booked.ts';
import { entriesOf, journalLines, purposes, type Booked, type Purpose } from './entries.ts';
import { asked, assetsIn, worked, yearsUpTo } from './register.ts';

export type YearAsked = { id: string; yearEnd: string; accounts: Partial<Record<Purpose, string>> };
export type YearBooked = { posting: string; assets: number };

const columns = [...purposes, 'asset', 'accumulated'] as const;

async function sentBefore(client: PoolClient, tenant: string, { id, yearEnd: end, accounts }: YearAsked): Promise<YearBooked | Refused | undefined> {
  const { rows } = await client.query<{ posting: string; assets: number; same: boolean }>(
    `SELECT p.id AS posting, count(b.asset_id)::int AS assets, coalesce(bool_and(b.year_end = $3 AND b.asked = $4::jsonb AND ${standing('b')}), false) AS same
     FROM postings p LEFT JOIN asset_year_bookings b ON b.tenant_id = p.tenant_id AND b.posting_id = p.id
     WHERE p.tenant_id = $1 AND p.external_id = $2 GROUP BY p.tenant_id, p.id`,
    [tenant, journalKey(id), end, JSON.stringify(accounts)],
  );
  const [held] = rows;
  if (!held) return undefined;
  if (held.same) return { posting: held.posting, assets: held.assets };
  return refused({ code: 'journal_exists', message: 'there is a journal with this id that was taken back or has other content' });
}

async function keptAccounts(client: PoolClient, tenant: string): Promise<Partial<Record<Purpose, string>>> {
  const { rows } = await client.query<{ purpose: Purpose; code: string }>(
    `SELECT DISTINCT ON (k.purpose) k.purpose, a.code FROM asset_accounts k
     JOIN accounts a ON a.tenant_id = k.tenant_id AND a.id = k.account_id
     WHERE k.tenant_id = $1 ORDER BY k.purpose, k.version DESC`,
    [tenant],
  );
  return Object.fromEntries(rows.map(({ purpose, code }) => [purpose, code]));
}

async function due(client: PoolClient, tenant: string, end: string, found: Registration): Promise<(Booked & { id: string })[] | Refused> {
  const { rows } = await client.query<{ asset: string }>(
    `SELECT b.asset_id AS asset FROM asset_year_bookings b WHERE b.tenant_id = $1 AND b.year_end = $2 AND ${standing('b')}`,
    [tenant, end],
  );
  const done = new Set(rows.map(({ asset }) => asset));
  const booked: (Booked & { id: string })[] = [];
  for (const asset of await assetsIn(client, tenant)) {
    if (done.has(asset.id)) continue;
    const ends = yearsUpTo(asset, end, found);
    if (ends.at(-1) !== end) continue;
    const year = worked(asset, asset.businessUse ?? {}, ends, found);
    if ('refused' in year) return year;
    const entries = entriesOf(BigInt(asset.cost.amount), year);
    if (Object.values(entries).every((amount) => amount === 0n)) continue;
    booked.push({ id: asset.id, asset: asset.account.code, accumulated: asset.accumulated?.code, entries });
  }
  return booked;
}

async function keep(client: PoolClient, tenant: string, chosen: Partial<Record<Purpose, string>>, now: Date) {
  const kept = await keptAccounts(client, tenant);
  for (const purpose of purposes) {
    const code = chosen[purpose];
    if (code === undefined || code === kept[purpose]) continue;
    await client.query(
      `INSERT INTO asset_accounts (tenant_id, purpose, version, account_id, set_at)
       SELECT $1, $2, coalesce((SELECT max(version) FROM asset_accounts WHERE tenant_id = $1 AND purpose = $2), 0) + 1, a.id, $4
       FROM accounts a WHERE a.tenant_id = $1 AND a.code = $3`,
      [tenant, purpose, code, now],
    );
  }
}

export async function bookAssetYear(
  database: Database,
  tenant: string,
  request: YearAsked,
  { by, now, late = {} }: { by: Actor; now: Date; late?: Late },
): Promise<YearBooked | Refused> {
  const { id, yearEnd: end, accounts } = request;
  if (!isDate(end)) return refused({ code: 'invalid_date', column: 'yearEnd', message: 'a date is not a calendar date' });
  return database.withTenant(tenant, async (client) => {
    await client.query("SET LOCAL lock_timeout = '8s'");
    await lockPostings(client, tenant);
    const before = await sentBefore(client, tenant, request);
    if (before) return before;
    const found = await asked(client, tenant);
    if ('refused' in found) return found;
    if (yearEnd(end, found.balances) !== end) return refused({ code: 'not_a_year_end', column: 'yearEnd', message: 'give the end of a financial year' });
    if ('refused' in bookingDay(end, late)) {
      return refused({ code: 'year_closed', message: `the books are closed up to ${late.lockedThrough}: open the year to ${end} before booking its depreciation`, value: end });
    }
    const booked = await due(client, tenant, end, found);
    if ('refused' in booked) return booked;
    if (!booked.length) return refused({ code: 'nothing_to_book', message: `no asset has anything left to book in the year to ${end}` });
    const chosen = { ...(await keptAccounts(client, tenant)), ...accounts };
    const built = journalLines(booked, chosen);
    if ('missing' in built) {
      return refusedAll(built.missing.map((purpose) => ({ code: 'account_needed', column: purpose, message: 'choose the account this is booked to' })));
    }
    const { rows } = await client.query<{ currency: string }>('SELECT home_currency AS currency FROM books WHERE tenant_id = $1', [tenant]);
    const journal: Journal = {
      id,
      date: end,
      reason: `Depreciation for the year to ${end}, ${booked.length} ${booked.length === 1 ? 'asset' : 'assets'}`,
      lines: built.lines.map(({ account, side, amount }) => ({ account, side, amount: formatAmount(amount, rows[0]!.currency) })),
    };
    const done = await journalIn(client, { tenant, by, journal, now, save: true, late });
    if ('refused' in done) return done;
    const posting = done.posting!;
    await client.query(
      `INSERT INTO asset_year_bookings (tenant_id, posting_id, year_end, asked, asset_id, ${columns.join(', ')})
       SELECT $1, $2, $3, $5, asset_id, ${columns.join(', ')}
       FROM jsonb_to_recordset($4) AS r (asset_id uuid, ${columns.map((column) => `${column} bigint`).join(', ')})`,
      [tenant, posting, end, JSON.stringify(booked.map(({ id: asset, entries }) => (
        { asset_id: asset, ...Object.fromEntries(columns.map((column) => [column, String(entries[column])])) }))), JSON.stringify(accounts)],
    );
    await keep(client, tenant, accounts, now);
    return { posting, assets: booked.length };
  });
}
