import type { PoolClient } from 'pg';
import type { BalanceDatePlan } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';
import { addDays, dayAfter, isDate, today } from '../dates.ts';
import { refused, type Refused } from '../refusal.ts';
import { heldThrough, refusedStart } from '../tax/period-change.ts';
import { periodHolding } from '../tax/return-preview.ts';
import { stands } from '../tax/stands.ts';
import { addSetting } from '../tax/stored-settings.ts';
import { finalThrough } from '../reports/year-end-kept.ts';
import { monthOn, yearEnd } from '../reports/years.ts';
import { joinedChanges, lastTaxed, registration, taxUsed, type Dated, type Registration } from '../tax/settings.ts';
import { record } from '../users/events.ts';
import { unfitTax } from './balance-date.ts';
import { addBalanceDate, startsBalanceDate } from './balance-dates.ts';
import { closedThrough } from './closes.ts';
import { lockPostings } from './opening-balances.ts';

export type Asked = { month: number; lastEnd?: string | undefined; gst?: { filingMonths: number; confirmed: boolean } | undefined };
export type Planned = BalanceDatePlan;
type Judged = Planned & { setting?: Dated };

type Books = Registration & { today: string; closed: string; final: string; first: boolean };

async function books(client: PoolClient, tenant: string, now: Date): Promise<Books | Refused> {
  const found = await registration(client, tenant);
  if ('refused' in found) return found;
  const { rows } = await client.query<{ zone: string; booked: boolean }>(
    `SELECT time_zone AS zone,
       EXISTS (SELECT FROM postings p WHERE p.tenant_id = b.tenant_id)
         OR EXISTS (SELECT FROM year_end_lines l WHERE l.tenant_id = b.tenant_id)
         OR EXISTS (SELECT FROM fixed_assets f WHERE f.tenant_id = b.tenant_id)
         OR EXISTS (SELECT FROM history_imports h WHERE h.tenant_id = b.tenant_id AND h.withdrawn_at IS NULL) AS booked
     FROM books b WHERE tenant_id = $1`,
    [tenant],
  );
  const closed = await closedThrough(client, tenant);
  const final = (await finalThrough(client, tenant)) ?? '';
  const first = found.balances.length === 1 && !rows[0]!.booked && !closed && !final && !(await lastTaxed(client, tenant));
  return { ...found, today: today(rows[0]!.zone, now), closed, final, first };
}

function made({ balances, first, history }: Books, { month, lastEnd, gst }: Asked): Planned | undefined {
  if (gst && history.at(-1)?.filingMonths !== gst.filingMonths) return undefined;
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

async function dependsOn(client: PoolClient, tenant: string, found: Books, from: string): Promise<Refused | undefined> {
  if (!found.first) {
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
  return undefined;
}

function unfit(found: Books, from: string, month: number): Refused | undefined {
  if (!unfitTax(found, from, month)) return undefined;
  const fits = fittingMonths(found, from);
  return refused({ code: 'tax_periods', message: 'the GST periods do not end on this balance date', value: fits.join(',') });
}

async function filedFrom(client: PoolClient, tenant: string, day: string): Promise<Refused | undefined> {
  const { rows } = await client.query<{ end: string | null }>(`SELECT max(period_end)::text AS "end" FROM tax_returns r WHERE tenant_id = $1 AND ${stands('r')}`, [tenant]);
  const end = rows[0]!.end;
  return end && end >= day ? refused({ code: 'tax_booked', message: `tax is booked or filed up to ${end}`, value: end }) : undefined;
}

async function tooLate(client: PoolClient, tenant: string, lastDay: string): Promise<Refused | undefined> {
  return refusedStart(dayAfter(lastDay), await heldThrough(client, tenant)) ?? (await filedFrom(client, tenant, lastDay));
}

const laterTax = () => refused({ code: 'tax_later', message: 'a later change of filing period is recorded: take it back first' });

async function changesKept(client: PoolClient, tenant: string, { history }: Books): Promise<Refused | undefined> {
  const booked = history.length > 1 && (await lastTaxed(client, tenant));
  if (!booked || history.at(-1)!.startsOn > booked) return undefined;
  return refused({ code: 'tax_changes_kept', message: `the GST periods were changed later and tax is booked or filed up to ${booked}`, value: booked });
}

async function stays(client: PoolClient, tenant: string, found: Books, from: string, month: number): Promise<Refused | undefined> {
  const needsTax = unfit(found, from, month);
  if (!needsTax || found.history.length > 1) return needsTax && ((await changesKept(client, tenant, found)) ?? needsTax);
  const code = (await taxUsed(client, tenant, found.id!)) ? 'tax_registration_kept' : 'tax_registration';
  return refused({ code, message: 'the GST registration was recorded with periods that do not end on the old balance date' });
}

const span = ({ start, end }: { start: string; end: string }) => ({ start, end });

function periodsWith(found: Books, next: Dated, { from, year }: Planned): BalanceDatePlan['gst'] | Refused {
  const changed = {
    ...found,
    history: [...found.history.filter(({ startsOn }) => startsOn < next.startsOn), next],
    balances: year ? [...found.balances, { startsOn: from, balanceMonth: next.balanceMonth }] : [{ startsOn: from, balanceMonth: next.balanceMonth }],
  };
  const first = periodHolding(changed, next.startsOn);
  if ('refused' in first) return first;
  const second = periodHolding(changed, dayAfter(first.end));
  if ('refused' in second) return second;
  const periods = [span(first), span(second)];
  if (!year) return { last: null, periods, due: first.due };
  const last = periodHolding(changed, year.to);
  return 'refused' in last ? last : { last, periods, due: first.due };
}

async function joined(client: PoolClient, tenant: string, found: Books, plan: Planned, month: number, filingMonths: number): Promise<Judged | Refused> {
  const latest = found.history.at(-1)!;
  if (found.first ? found.history.length > 1 : latest.startsOn >= plan.from) return laterTax();
  const startsOn = plan.year ? dayAfter(plan.year.to) : latest.startsOn;
  const setting: Dated = { ...latest, startsOn, filingMonths, cycleEndMonth: month, balanceMonth: month };
  const refusal = found.country.tax.checkSettings(setting) ?? (plan.year ? await tooLate(client, tenant, plan.year.to) : undefined);
  if (refusal) return refusal;
  const gst = periodsWith(found, setting, plan);
  if (gst && 'refused' in gst) return gst;
  return { ...plan, gst, setting };
}

async function judge(client: PoolClient, tenant: string, found: Books, { month, lastEnd, gst }: Asked): Promise<Judged | Refused> {
  if (!Number.isInteger(month) || month < 1 || month > 12) return refused({ code: 'balance_month', message: 'the month of the balance date is 1 to 12' });
  const from = found.first ? found.balances[0]!.startsOn : lastEnd && addDays(lastEnd, 1);
  if (!from || (!found.first && !oldEnds(found).includes(lastEnd!))) {
    return refused({ code: 'balance_from', message: 'the new date follows one of the year ends offered' });
  }
  if (!found.first && month === monthOn(lastEnd!, found.balances)) {
    return refused({ code: 'balance_same', message: 'the balance date is already in this month' });
  }
  const held = await dependsOn(client, tenant, found, from);
  if (held) return held;
  const months = [...found.balances, { startsOn: from, balanceMonth: month }];
  const plan = { from, year: found.first ? null : { from, to: yearEnd(from, months) } };
  const needsTax = unfit(found, from, month);
  if (!needsTax) return gst ? refused({ code: 'tax_fits', message: 'the periods already end on this balance date: change how often you file on its own' }) : plan;
  return gst ? joined(client, tenant, found, plan, month, gst.filingMonths) : needsTax;
}

async function unapproved(client: PoolClient, tenant: string): Promise<boolean> {
  const { rows } = await client.query<{ action: string }>(
    `SELECT action FROM events WHERE tenant_id = $1
       AND action IN ('balance_date_set', 'balance_date_unapproved', 'balance_date_taken_back') ORDER BY seq`,
    [tenant],
  );
  const standing = rows.reduce<string[]>((made, { action }) => (action === 'balance_date_taken_back' ? made.slice(0, -1) : [...made, action]), []);
  return standing.at(-1) === 'balance_date_unapproved';
}

export function balanceDateChoice(database: Database, tenant: string, now: Date) {
  return database.withTenant(tenant, async (client) => {
    const found = await books(client, tenant, now);
    if ('refused' in found) return found;
    const { balances, country, first } = found;
    const ends = first ? [] : oldEnds(found);
    const lastEnd = ends.filter((end) => end < found.today).at(-1) ?? ends[0] ?? '';
    const [before, latest] = balances.slice(-2);
    return {
      month: monthOn(found.today, balances)!,
      first,
      ends,
      lastEnd,
      usual: country.balanceMonth,
      words: country.balanceDateWords,
      last: latest ? { from: latest.startsOn, was: before!.balanceMonth, withPeriods: joinedChanges(found).some(({ balanceFrom }) => balanceFrom === latest.startsOn) } : null,
      unapproved: await unapproved(client, tenant),
    };
  });
}

export function planBalanceDate(database: Database, tenant: string, asked: Asked, now: Date): Promise<Planned | Refused> {
  return database.withTenant(tenant, async (client) => {
    const found = await books(client, tenant, now);
    if ('refused' in found) return found;
    const judged = await judge(client, tenant, found, asked);
    if ('refused' in judged) return judged;
    const { setting, ...plan } = judged;
    return plan;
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
      if (asked.approved && found.first) await recordApproval(client, tenant, { by, now });
      return already;
    }
    const judged = await judge(client, tenant, found, asked);
    if ('refused' in judged) return judged;
    const { setting, gst: _dates, ...planned } = judged;
    if (setting && !asked.gst!.confirmed) return refused({ code: 'tax_confirm', message: 'the tax office has to confirm a change of filing period' });
    if (!asked.approved && !found.first) {
      return refused({ code: 'balance_approval', message: 'a change of balance date needs the approval of the tax office' });
    }
    await addBalanceDate(client, tenant, planned.from, asked.month);
    const action = asked.approved || asked.month === found.country.balanceMonth ? 'balance_date_set' : 'balance_date_unapproved';
    await record(client, { tenant, at: now, by, action, subject: tenant });
    if (setting) {
      await addSetting(client, tenant, found.id!, setting);
      await record(client, { tenant, at: now, by, action: 'tax_set', subject: found.id! });
    }
    return planned;
  });
}

async function recordApproval(client: PoolClient, tenant: string, { by, now }: { by: { user: string }; now: Date }): Promise<void> {
  if (await unapproved(client, tenant)) await record(client, { tenant, at: now, by, action: 'balance_date_set', subject: tenant });
}

export function approveBalanceDate(database: Database, tenant: string, who: { by: { user: string }; now: Date }): Promise<void> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    await recordApproval(client, tenant, who);
  });
}

export function takeBackBalanceDate(
  database: Database,
  tenant: string,
  from: string,
  { by, now }: { by: { user: string }; now: Date },
): Promise<Refused | undefined> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const found = await books(client, tenant, now);
    if ('refused' in found) return found;
    const [before, latest] = found.balances.slice(-2);
    if (latest?.startsOn !== from) {
      const kept = isDate(from) && (await startsBalanceDate(client, tenant, from));
      if (kept && !found.balances.some(({ startsOn }) => startsOn === from)) return undefined;
      return refused({ code: 'balance_last', message: 'only the last change of balance date can be taken back' });
    }
    const together = joinedChanges(found).find(({ balanceFrom }) => balanceFrom === from);
    const history = together ? found.history.filter(({ startsOn }) => startsOn < together.takesOver) : found.history;
    const held =
      (await dependsOn(client, tenant, found, from)) ??
      (together && found.history.at(-1)!.startsOn !== together.takesOver ? ((await changesKept(client, tenant, found)) ?? laterTax()) : undefined) ??
      (together
        ? ((await tooLate(client, tenant, addDays(together.takesOver, -1))) ?? unfit({ ...found, history }, from, before!.balanceMonth))
        : await stays(client, tenant, found, from, before!.balanceMonth));
    if (held) return held;
    await addBalanceDate(client, tenant, from, before!.balanceMonth);
    await record(client, { tenant, at: now, by, action: 'balance_date_taken_back', subject: tenant });
    if (together) {
      await addSetting(client, tenant, found.id!, { ...history.at(-1)!, startsOn: together.takesOver });
      await record(client, { tenant, at: now, by, action: 'tax_period_taken_back', subject: found.id! });
    }
    return undefined;
  });
}
