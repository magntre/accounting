import type { PoolClient } from 'pg';
import type { TaxPeriodChoice, TaxPeriodNext, TaxPeriodRequest } from '../../../../libs/api/src/routes.ts';
import { closedThrough } from '../books/closes.ts';
import { lockPostings } from '../books/opening-balances.ts';
import type { Day } from '../countries/tax.ts';
import type { Database } from '../database/database.ts';
import { addDays, isDate, today } from '../dates.ts';
import { refused, type Refused } from '../refusal.ts';
import { monthOn } from '../reports/years.ts';
import { record } from '../users/events.ts';
import { periodHolding } from './return-preview.ts';
import { joinedChanges, lastTaxed, registration, type By, type Dated, type Registration } from './settings.ts';
import { stands } from './stands.ts';
import { addSetting, sameCycle, startsSetting } from './stored-settings.ts';

export const fromRegistration = 'registration';

async function mayRestate(client: PoolClient, tenant: string, found: Registration, closed: Day): Promise<boolean> {
  if (found.history.length !== 1 || closed >= found.history[0]!.startsOn) return false;
  const { rowCount } = await client.query(`SELECT FROM tax_returns r WHERE tenant_id = $1 AND registration_id = $2 AND ${stands('r')} LIMIT 1`, [tenant, found.id]);
  return !rowCount;
}

export async function heldThrough(client: PoolClient, tenant: string): Promise<{ closed: Day; booked: Day }> {
  return { closed: await closedThrough(client, tenant), booked: (await lastTaxed(client, tenant)) ?? '' };
}

const withBalanceDate = (found: Registration, from: string) => joinedChanges(found).some(({ takesOver }) => takesOver === from);

function endsAfter(found: Registration, now: Day, floor: Day): Day[] {
  const ends: Day[] = [];
  const from = [floor, found.history.at(-1)!.startsOn, addDays(now, -400)].toSorted().at(-1)!;
  const until = addDays(now, 400);
  for (let day = from; day <= until; ) {
    const period = periodHolding(found, day);
    if ('refused' in period) break;
    ends.push(period.end);
    day = addDays(period.end, 1);
  }
  return ends;
}

async function bookedEntries(client: PoolClient, tenant: string, id: string): Promise<number> {
  const { rows } = await client.query<{ entries: number }>(
    `SELECT count(DISTINCT d.posting_id)::int AS entries FROM tax_rows r
     JOIN tax_dues d ON d.tenant_id = r.tenant_id AND d.tax_row_id = r.id
     JOIN postings p ON p.tenant_id = d.tenant_id AND p.id = d.posting_id AND p.state <> 'refused'
     WHERE r.tenant_id = $1 AND r.registration_id = $2`,
    [tenant, id],
  );
  return rows[0]!.entries;
}

export function periodChoice(database: Database, tenant: string, now: Date): Promise<TaxPeriodChoice | Refused> {
  return database.withTenant(tenant, async (client) => {
    const found = await registration(client, tenant);
    if ('refused' in found) return found;
    const latest = found.history.at(-1);
    if (!latest) return { ends: [], usual: '', fromRegistration: null, last: null };
    const { rows } = await client.query<{ zone: string }>('SELECT time_zone AS zone FROM books WHERE tenant_id = $1', [tenant]);
    const day = today(rows[0]!.zone, now);
    const { closed, booked } = await heldThrough(client, tenant);
    const ends = endsAfter(found, day, [closed, booked].toSorted().at(-1)!);
    const restate = await mayRestate(client, tenant, found, closed);
    return {
      ends,
      usual: ends.find((end) => end >= day) ?? ends[0] ?? '',
      fromRegistration: restate ? { booked: await bookedEntries(client, tenant, found.id!) } : null,
      last: found.history.length > 1 && latest.startsOn > closed && latest.startsOn > booked && !withBalanceDate(found, latest.startsOn) ? latest.startsOn : null,
    };
  });
}

function refusedByBalanceDates({ country, balances }: Registration, next: Dated): Refused | undefined {
  const later = balances.filter(({ startsOn }) => startsOn > next.startsOn).map(({ balanceMonth }) => balanceMonth);
  for (const balanceMonth of [monthOn(next.startsOn, balances) ?? next.balanceMonth, ...later]) {
    const unfit = country.tax.checkSettings({ ...next, balanceMonth });
    if (unfit) return unfit;
  }
  return undefined;
}

export function refusedStart(start: Day, { closed, booked }: { closed: Day; booked: Day }): Refused | undefined {
  if (start <= closed) return refused({ code: 'books_closed', message: `the books are closed up to ${closed}`, value: closed });
  if (start <= booked) return refused({ code: 'tax_booked', message: `tax is booked or filed up to ${booked}`, value: booked });
  return undefined;
}

type Planned = { id: string; found: Registration; next: Dated; standing: boolean };

async function planned(client: PoolClient, tenant: string, asked: TaxPeriodRequest): Promise<Planned | Refused> {
  const found = await registration(client, tenant);
  if ('refused' in found) return found;
  const latest = found.history.at(-1);
  if (!latest) return refused({ code: 'not_registered', message: 'the business is not registered for tax here' });
  if (!asked.confirmed) return refused({ code: 'tax_confirm', message: 'the tax office has to confirm a change of filing period' });
  const restated = asked.after === fromRegistration;
  if (!restated && !isDate(asked.after)) return refused({ code: 'date', message: 'the new periods start after a date as YYYY-MM-DD' });
  const next: Dated = {
    ...latest,
    startsOn: restated ? found.history[0]!.startsOn : addDays(asked.after, 1),
    filingMonths: Number(asked.filingMonths),
    cycleEndMonth: Number(asked.cycleEndMonth),
  };
  const unfit = refusedByBalanceDates(found, next);
  if (unfit) return unfit;
  const plan = { id: found.id!, found, next, standing: false };
  if (sameCycle(next, latest)) {
    return next.startsOn === latest.startsOn ? { ...plan, standing: true } : refused({ code: 'tax_same', message: 'you already file for these periods' });
  }
  if (restated) {
    if (!(await mayRestate(client, tenant, found, await closedThrough(client, tenant)))) {
      return refused({ code: 'tax_from', message: 'the periods can no longer change from the day of registration' });
    }
    return plan;
  }
  const period = periodHolding(found, asked.after);
  if ('refused' in period || period.end !== asked.after || next.startsOn <= latest.startsOn) {
    return refused({ code: 'tax_from', message: 'the new periods start after one of the period ends offered' });
  }
  return refusedStart(next.startsOn, await heldThrough(client, tenant)) ?? plan;
}

export function nextFilingPeriods(database: Database, tenant: string, asked: TaxPeriodRequest): Promise<TaxPeriodNext | Refused> {
  return database.withTenant(tenant, async (client) => {
    const plan = await planned(client, tenant, asked);
    if ('refused' in plan) return plan;
    const { found, next } = plan;
    const changed = { ...found, history: [...found.history.filter(({ startsOn }) => startsOn < next.startsOn), next] };
    const first = periodHolding(changed, next.startsOn);
    if ('refused' in first) return first;
    const second = periodHolding(changed, addDays(first.end, 1));
    if ('refused' in second) return second;
    return { periods: [first, second].map(({ start, end }) => ({ start, end })), due: first.due };
  });
}

export function changeFilingPeriod(database: Database, tenant: string, asked: TaxPeriodRequest, { by, now }: By & { by: string }): Promise<Refused | undefined> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const plan = await planned(client, tenant, asked);
    if ('refused' in plan) return plan;
    if (plan.standing) return undefined;
    await addSetting(client, tenant, plan.id, plan.next);
    await record(client, { tenant, at: now, by: { user: by }, action: 'tax_set', subject: plan.id });
    return undefined;
  });
}

export function takeBackFilingPeriod(database: Database, tenant: string, from: string, { by, now }: By): Promise<Refused | undefined> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const found = await registration(client, tenant);
    if ('refused' in found) return found;
    const [before, latest] = found.history.slice(-2);
    if (!latest || latest.startsOn !== from) {
      const kept = isDate(from) && !!found.id && (await startsSetting(client, tenant, found.id, from));
      if (kept && !found.history.some(({ startsOn }) => startsOn === from)) return undefined;
      return refused({ code: 'tax_last', message: 'only the last change of filing period can be taken back' });
    }
    if (withBalanceDate(found, from)) return refused({ code: 'tax_joined', message: 'these periods came with a change of balance date: take that back' });
    const held = refusedStart(from, await heldThrough(client, tenant));
    if (held) return held;
    await addSetting(client, tenant, found.id!, { ...before!, startsOn: from });
    await record(client, { tenant, at: now, by: { user: by }, action: 'tax_period_taken_back', subject: found.id! });
    return undefined;
  });
}
