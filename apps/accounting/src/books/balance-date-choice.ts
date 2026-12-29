import type { PoolClient } from 'pg';
import type { Database } from '../database/database.ts';
import { addDays, today } from '../dates.ts';
import { refused, type Refused } from '../refusal.ts';
import { finalThrough } from '../reports/year-end-kept.ts';
import { monthOn, yearEnd } from '../reports/years.ts';
import { lastTaxed, registration, type Registration } from '../tax/settings.ts';
import { record } from '../users/events.ts';
import { unfitTax } from './balance-date.ts';
import { addBalanceDate } from './balance-dates.ts';
import { closedThrough } from './closes.ts';
import { lockPostings } from './opening-balances.ts';

export type Asked = { month: number; lastEnd?: string | undefined };
export type Planned = { from: string; year: { from: string; to: string } | null };

type Books = Registration & { today: string; closed: string; final: string; first: boolean };

async function books(client: PoolClient, tenant: string, now: Date): Promise<Books | Refused> {
  const found = await registration(client, tenant);
  if ('refused' in found) return found;
  const { rows } = await client.query<{ zone: string; booked: boolean }>(
    `SELECT time_zone AS zone,
       EXISTS (SELECT FROM postings p WHERE p.tenant_id = b.tenant_id)
         OR EXISTS (SELECT FROM year_end_lines l WHERE l.tenant_id = b.tenant_id)
         OR EXISTS (SELECT FROM history_imports h WHERE h.tenant_id = b.tenant_id AND h.withdrawn_at IS NULL) AS booked
     FROM books b WHERE tenant_id = $1`,
    [tenant],
  );
  const closed = await closedThrough(client, tenant);
  const final = (await finalThrough(client, tenant)) ?? '';
  const first = found.balances.length === 1 && !rows[0]!.booked && !closed && !final && !(await lastTaxed(client, tenant));
  return { ...found, today: today(rows[0]!.zone, now), closed, final, first };
}

function made({ balances, first }: Books, { month, lastEnd }: Asked): Planned | undefined {
  const latest = balances.at(-1)!;
  const from = first ? latest.startsOn : lastEnd && addDays(lastEnd, 1);
  if (latest.startsOn !== from || latest.balanceMonth !== month) return undefined;
  return { from, year: first ? null : { from, to: yearEnd(from, balances) } };
}

function oldEnds({ balances, today: day }: Books): string[] {
  const near = Array.from({ length: 40 }, (_, step) => yearEnd(addDays(day, 28 * step - 730), balances));
  const latest = balances.at(-1)!.startsOn;
  return [...new Set(near)].filter((end) => end >= latest);
}

function fittingMonths(found: Books, from: string): number[] {
  return Array.from({ length: 12 }, (_, at) => at + 1).filter((month) => !unfitTax(found, from, month));
}

async function judge(client: PoolClient, tenant: string, found: Books, { month, lastEnd }: Asked): Promise<Planned | Refused> {
  if (!Number.isInteger(month) || month < 1 || month > 12) return refused({ code: 'balance_month', message: 'the month of the balance date is 1 to 12' });
  const from = found.first ? found.balances[0]!.startsOn : lastEnd && addDays(lastEnd, 1);
  if (!from || (!found.first && !oldEnds(found).includes(lastEnd!))) {
    return refused({ code: 'balance_from', message: 'the new date follows one of the year ends offered' });
  }
  if (!found.first) {
    if (month === monthOn(lastEnd!, found.balances)) return refused({ code: 'balance_same', message: 'the balance date is already in this month' });
    if (from <= found.final) return refused({ code: 'year_final', message: `the year to ${found.final} is marked final`, value: found.final });
    if (from <= found.closed) return refused({ code: 'books_closed', message: `the books are closed up to ${found.closed}`, value: found.closed });
    const { rowCount } = await client.query(
      `SELECT FROM year_end_lines l WHERE l.tenant_id = $1 AND l.year_to >= $2
         AND NOT EXISTS (SELECT FROM year_end_removals r WHERE r.tenant_id = l.tenant_id AND r.line_id = l.id) LIMIT 1`,
      [tenant, from],
    );
    if (rowCount) return refused({ code: 'year_lines', message: `typed year-end lines sit in a year ending on or after ${from}`, value: from });
    const imported = await client.query('SELECT FROM history_imports h WHERE h.tenant_id = $1 AND h.ends_on >= $2 AND h.withdrawn_at IS NULL LIMIT 1', [tenant, from]);
    if (imported.rowCount) return refused({ code: 'history_imported', message: `imported history covers days on or after ${from}`, value: from });
  }
  if (unfitTax(found, from, month)) {
    const fits = fittingMonths(found, from);
    return refused({ code: 'tax_periods', message: 'the GST periods do not end on this balance date', value: fits.join(',') });
  }
  if (found.first) return { from, year: null };
  const to = yearEnd(from, [...found.balances, { startsOn: from, balanceMonth: month }]);
  return { from, year: { from, to } };
}

async function approvalUnrecorded(client: PoolClient, tenant: string): Promise<boolean> {
  const { rows } = await client.query<{ action: string }>(
    `SELECT action FROM events WHERE tenant_id = $1 AND action IN ('balance_date_set', 'balance_date_unapproved') ORDER BY seq DESC LIMIT 1`,
    [tenant],
  );
  return rows[0]?.action !== 'balance_date_set';
}

export function balanceDateChoice(database: Database, tenant: string, now: Date) {
  return database.withTenant(tenant, async (client) => {
    const found = await books(client, tenant, now);
    if ('refused' in found) return found;
    const { balances, country, first } = found;
    const ends = first ? [] : oldEnds(found);
    const lastEnd = ends.filter((end) => end < found.today).at(-1) ?? ends[0] ?? '';
    return { month: monthOn(found.today, balances)!, first, ends, lastEnd, usual: country.balanceMonth, words: country.balanceDateWords };
  });
}

export function planBalanceDate(database: Database, tenant: string, asked: Asked, now: Date): Promise<Planned | Refused> {
  return database.withTenant(tenant, async (client) => {
    const found = await books(client, tenant, now);
    return 'refused' in found ? found : judge(client, tenant, found, asked);
  });
}

export function chooseBalanceDate(
  database: Database,
  tenant: string,
  asked: Asked & { approved: boolean },
  { by, now }: { by: { user: string }; now: Date },
): Promise<Planned | Refused> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const found = await books(client, tenant, now);
    if ('refused' in found) return found;
    const already = made(found, asked);
    if (already) {
      if (asked.approved && found.first && asked.month !== found.country.balanceMonth && (await approvalUnrecorded(client, tenant))) {
        await record(client, { tenant, at: now, by, action: 'balance_date_set', subject: tenant });
      }
      return already;
    }
    const planned = await judge(client, tenant, found, asked);
    if ('refused' in planned) return planned;
    if (!asked.approved && !found.first) {
      return refused({ code: 'balance_approval', message: 'a change of balance date needs the approval of the tax office' });
    }
    await addBalanceDate(client, tenant, planned.from, asked.month);
    const action = asked.approved || asked.month === found.country.balanceMonth ? 'balance_date_set' : 'balance_date_unapproved';
    await record(client, { tenant, at: now, by, action, subject: tenant });
    return planned;
  });
}
