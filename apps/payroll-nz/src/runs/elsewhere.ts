import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import { parseDate, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { HolidayRegion } from '../../../../libs/payroll-nz/src/nz/holiday-regions.ts';
import { publicHolidaysFor, weekendHolidayDates } from '../../../../libs/payroll-nz/src/nz/calc/public-holidays.ts';
import { refused, type Refused } from '../../../../libs/signin/src/refused.ts';
import { notAllowed, type Actor } from '../access/actor.ts';
import { locked } from '../days/store.ts';
import { anniversaryProblem } from './holidays.ts';
import { holidaysAnswered, type LeaveKind, type PaidElsewhere } from './past.ts';
import { replacedRun } from './standing.ts';
import { readBack, written } from './stored.ts';

export type Recording = {
  readonly runId: string;
  readonly employmentId: string;
  readonly replaces: string | null;
  readonly record: PaidElsewhere | null;
};

const publicHolidayDates = (year: number) =>
  [true, false].flatMap((worked) =>
    publicHolidaysFor({
      year,
      weekendDaysOtherwiseWorked: new Map(weekendHolidayDates(year).map((date) => [date, worked])),
      transferAgreed: false,
    }).map(({ date }) => date),
  );

const ordered = <T>(items: readonly T[]) => [...items].sort((one, other) => written(one).localeCompare(written(other)));

export function sameRecord(one: PaidElsewhere | null, other: PaidElsewhere | null): boolean {
  if (!one || !other) return one === other;
  const inOrder = (record: PaidElsewhere) => ({
    ...record,
    lines: ordered(record.lines),
    days: ordered(record.days),
    leave: ordered(record.leave),
    publicHolidays: ordered(record.publicHolidays),
  });
  return isDeepStrictEqual(inOrder(one), inOrder(other));
}

const twice = (keys: readonly string[]) => new Set(keys).size !== keys.length;

export const holidaysIn = (from: CalendarDate, to: CalendarDate) =>
  [...new Set([from, to].flatMap((date) => publicHolidayDates(Number(date.slice(0, 4)))))].filter((date) => date >= from && date <= to).sort();

export function problemWith(record: PaidElsewhere, from: CalendarDate, to: CalendarDate, today: CalendarDate): string | undefined {
  const { lines, days, leave, publicHolidays } = record;
  if (!lines.some(({ kind, amountCents }) => kind !== 'reimbursement' && kind !== 'employer-superannuation' && amountCents > 0n)) return 'give the pay for work or leave';
  if (record.paidOn < from || record.paidOn > today) return `the day it was paid is from ${from} to today`;
  const answered = holidaysAnswered(record);
  const dates = [...days, ...leave, ...answered].map(({ date }) => date);
  if (dates.some((date) => date < from || date > to)) return `every day is from ${from} to ${to}`;
  if (twice(days.map(({ date, day }) => `${date} ${day}`))) return 'a day of work is given twice';
  if (days.some(({ date }) => days.filter((one) => one.date === date).reduce((sum, one) => sum + one.hoursHundredths, 0) > 2400)) return 'a day has more than 24 hours';
  if (twice(leave.map(({ date }) => date))) return 'a day of leave is given twice';
  if (twice(answered.map(({ date }) => date))) return 'a public holiday is given twice';
  const holidays = new Set(holidaysIn(from, to));
  const other = publicHolidays.find(({ date }) => !holidays.has(date));
  if (other) return `${other.date} is not a public holiday`;
  if (answered.some(({ worked, alternativeOwed }) => alternativeOwed && !worked)) {
    return 'an alternative holiday is owed only for a public holiday that was worked';
  }
  const atWork = new Set(days.filter(({ day }) => day === 'worked').map(({ date }) => date));
  const unlisted = answered.find(({ date, worked }) => worked && !atWork.has(date));
  if (unlisted) return `${unlisted.date} is answered as a public holiday worked, so give it among the days worked`;
  const denied = answered.find(({ date, worked }) => !worked && atWork.has(date));
  if (denied) return `${denied.date} is among the days worked, so the public holiday on it cannot be answered as not worked`;
  if (!days.length && lines.some(({ kind, amountCents }) => (kind === 'time-worked' || kind === 'paid-leave') && amountCents > 0n)) {
    return 'give the days worked or on paid leave behind the pay';
  }
  return undefined;
}

async function leftOutPeriod(client: PoolClient, tenant: string, { runId, employmentId }: Pick<Recording, 'runId' | 'employmentId'>) {
  const { rows } = await client.query<{ from: CalendarDate; to: CalendarDate; paid: boolean }>(
    `SELECT r.period_from::text AS "from", r.period_to::text AS "to",
       EXISTS (SELECT FROM pay_run_pays p
         JOIN pay_runs o ON o.tenant_id = p.tenant_id AND o.id = p.run_id
         JOIN pay_run_approvals b ON b.tenant_id = o.tenant_id AND b.run_id = o.id
         WHERE p.tenant_id = l.tenant_id AND p.employment_id = l.employment_id
           AND o.period_from <= r.period_to AND o.period_to >= r.period_from AND NOT ${replacedRun('o')}) AS paid
     FROM pay_run_left_out l
     JOIN pay_runs r ON r.tenant_id = l.tenant_id AND r.id = l.run_id
     JOIN pay_run_approvals a ON a.tenant_id = r.tenant_id AND a.run_id = r.id
     WHERE l.tenant_id = $1 AND l.run_id = $2 AND l.employment_id = $3 AND NOT ${replacedRun('r')}`,
    [tenant, runId, employmentId],
  );
  return rows[0];
}

async function todayOf(client: PoolClient, tenant: string): Promise<CalendarDate> {
  const { rows } = await client.query<{ today: string }>('SELECT (now() AT TIME ZONE time_zone)::date::text AS today FROM employers WHERE tenant_id = $1', [tenant]);
  return parseDate(rows[0]!.today);
}

const currentRecord = async (client: PoolClient, tenant: string, employmentId: string, from: CalendarDate, to: CalendarDate) => {
  const { rows } = await client.query<{ id: string; replaces: string | null; record: string | null }>(
    `SELECT e.id, e.replaces, e.record::text AS record FROM pay_elsewhere e WHERE e.tenant_id = $1 AND e.employment_id = $2 AND e.period_from = $3 AND e.period_to = $4
       AND NOT EXISTS (SELECT FROM pay_elsewhere n WHERE n.tenant_id = e.tenant_id AND n.replaces = e.id)`,
    [tenant, employmentId, from, to],
  );
  const [one] = rows;
  return one && { id: one.id, replaces: one.replaces, record: one.record === null ? null : readBack<PaidElsewhere>(one.record) };
};

async function regionsOf(client: PoolClient, tenant: string, employmentId: string) {
  const { rows } = await client.query<{ dated: CalendarDate; region: HolidayRegion }>(
    'SELECT dated::text AS dated, holiday_region AS region FROM current_terms WHERE tenant_id = $1 AND employment_id = $2 ORDER BY dated',
    [tenant, employmentId],
  );
  return (date: CalendarDate) => rows.filter(({ dated }) => dated <= date).at(-1)?.region;
}

export type OnRecord = {
  readonly date: CalendarDate;
  readonly kind: 'hours' | 'leave';
  readonly leave: LeaveKind | 'public-holiday' | null;
  readonly hoursHundredths: number;
};

export type ToRecord = {
  readonly employmentId: string;
  readonly from: CalendarDate;
  readonly to: CalendarDate;
  readonly today: CalendarDate;
  readonly holidays: readonly CalendarDate[];
  readonly onRecord: readonly OnRecord[];
  readonly current: { readonly id: string; readonly record: PaidElsewhere | null } | null;
};

const enteredSql = `SELECT r.worked_on::text AS date, 'hours' AS kind, NULL AS leave,
    round((r.ordinary_seconds + r.overtime_seconds) / 36.0)::int AS "hoursHundredths" FROM hours r
  WHERE r.tenant_id = $1 AND r.employment_id = $2 AND r.worked_on BETWEEN $3 AND $4 AND r.ordinary_seconds + r.overtime_seconds > 0
    AND NOT EXISTS (SELECT FROM hours n WHERE n.tenant_id = r.tenant_id AND n.replaces = r.id)
  UNION SELECT r.taken_on::text, 'leave', r.kind, round(r.taken_seconds / 36.0)::int FROM leave r
  WHERE r.tenant_id = $1 AND r.employment_id = $2 AND r.taken_on BETWEEN $3 AND $4 AND r.taken_seconds > 0 AND r.kind <> 'unpaid'
    AND NOT EXISTS (SELECT FROM leave n WHERE n.tenant_id = r.tenant_id AND n.replaces = r.id)
  ORDER BY date, kind`;

export function readElsewhere(database: Database, actor: Actor, runId: string, employmentId: string): Promise<ToRecord | Refused> {
  const { tenant } = actor;
  return database.withTenant(tenant, async (client) => {
    const notMine = await notAllowed(client, actor, 'pay.run');
    if (notMine) return notMine;
    const period = await leftOutPeriod(client, tenant, { runId, employmentId });
    if (!period || period.paid) return refused('not_left_out', 'only someone an approved run left out, and no run has paid since, can have pay recorded');
    const { from, to } = period;
    const entered = await client.query<OnRecord>(enteredSql, [tenant, employmentId, from, to]);
    const current = await currentRecord(client, tenant, employmentId, from, to);
    return {
      employmentId,
      from,
      to,
      today: await todayOf(client, tenant),
      holidays: holidaysIn(from, to),
      onRecord: entered.rows,
      current: current ? { id: current.id, record: current.record } : null,
    };
  });
}

export function recordElsewhere(database: Database, actor: Actor, recording: Recording, on?: CalendarDate): Promise<{ id: string } | Refused> {
  const { tenant, user } = actor;
  const { employmentId, replaces, record } = recording;
  return database.withTenant(tenant, async (client) => {
    await locked(client, tenant);
    const notMine = await notAllowed(client, actor, 'pay.run');
    if (notMine) return notMine;
    const period = await leftOutPeriod(client, tenant, recording);
    if (!period || period.paid) return refused('not_left_out', 'only someone an approved run left out, and no run has paid since, can have pay recorded');
    const { from, to } = period;
    const problem = record && problemWith(record, from, to, on ?? (await todayOf(client, tenant)));
    if (problem) return refused('invalid_record', problem);
    const answered = record?.anniversaryDay;
    const notTheirs = answered !== undefined && anniversaryProblem(answered?.date ?? null, period, await regionsOf(client, tenant, employmentId));
    if (notTheirs) return refused('invalid_record', notTheirs);
    if (!record && replaces === null) return refused('invalid_record', 'there is no record to take back');
    const current = await currentRecord(client, tenant, employmentId, from, to);
    if (current && current.replaces === replaces && sameRecord(current.record, record)) return { id: current.id };
    if ((current?.id ?? null) !== replaces) return refused('not_current', 'what is on record for this period has changed: look again');
    const id = randomUUID();
    await client.query(
      `INSERT INTO pay_elsewhere (tenant_id, id, employment_id, period_from, period_to, replaces, record, recorded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [tenant, id, employmentId, from, to, replaces, record && written(record), user],
    );
    return { id };
  });
}
