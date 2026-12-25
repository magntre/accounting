import type { Database } from '../database/database.ts';
import { isDate } from '../dates.ts';
import { refused, type Refused } from '../refusal.ts';
import { lastTaxed, registration, type Registration } from '../tax/settings.ts';
import { record } from '../users/events.ts';
import { balanceDates, monthOf } from './balance-dates.ts';
import { lockPostings } from './opening-balances.ts';

export type Given = { from: string; month: string };
export type Unfit = { from: string; settingFrom: string; why: string };

export function unfitTax({ country, history }: Registration, from: string, month: number): Unfit | undefined {
  const inForce = history.findLastIndex(({ startsOn }) => startsOn <= from);
  for (const setting of history.slice(Math.max(inForce, 0))) {
    const unfit = country.tax.checkSettings({ ...setting, balanceMonth: month });
    if (unfit) {
      const since = setting.startsOn > from ? setting.startsOn : from;
      return { from: since, settingFrom: setting.startsOn, why: unfit.refused[0].message };
    }
  }
  return undefined;
}

export async function setBalanceDate(
  database: Database,
  tenant: string,
  { from, month }: Given,
  { by, now }: { by: string; now: Date },
): Promise<{ changed: boolean; unfit?: Unfit } | Refused> {
  const balanceMonth = monthOf(month);
  if (!isDate(from)) return refused({ code: 'date', message: '--from is a date as YYYY-MM-DD' });
  if (!balanceMonth) return refused({ code: 'balance_month', message: 'the month of the balance date is 1 to 12' });
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const found = await registration(client, tenant);
    if ('refused' in found) return found;
    const { balances } = found;
    if (balances.some((dated) => dated.startsOn === from && dated.balanceMonth === balanceMonth)) return { changed: false };
    const latest = balances.at(-1);
    if (latest && from <= latest.startsOn) {
      return refused({ code: 'balance_from', message: `a new balance date applies from after ${latest.startsOn}` });
    }
    const unfit = unfitTax(found, from, balanceMonth);
    const reached = unfit && (await lastTaxed(client, tenant));
    if (unfit && reached && unfit.from <= reached) {
      return refused({
        code: 'tax_booked',
        message: `tax is booked up to ${reached} under a setting this would not fit, so apply it from after that`,
      });
    }
    await client.query('INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ($1, $2, $3)', [
      tenant,
      from,
      balanceMonth,
    ]);
    await record(client, { tenant, at: now, by: { operator: by }, action: 'balance_date_set', subject: tenant });
    return { changed: true, unfit };
  });
}

export async function listBalanceDates(database: Database, tenant: string) {
  return database.withTenant(tenant, (client) => balanceDates(client, tenant));
}
