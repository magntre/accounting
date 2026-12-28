import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import { parseDate, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { PayFrequency } from '../../../../libs/payroll-nz/src/nz/rules/paye.ts';
import { refused, type Refused } from '../../../../libs/signin/src/refused.ts';
import { notAllowed, type Actor } from '../access/actor.ts';
import { locked, othersMayApprove } from '../days/store.ts';
import { keepJournal } from '../journal/store.ts';
import { refusedOwnEntry } from '../days/rules.ts';
import { assembleRun, type Assembled, type RunRequest } from './assemble.ts';
import { runFacts } from './facts.ts';
import { refusedCover, type Earlier } from './rules.ts';
import { readBack, written } from './stored.ts';

export type Calculation = RunRequest & { readonly replaces?: string };

export type Calculated = { readonly id: string; readonly withoutHours: readonly string[] };

const notReplaced = 'NOT EXISTS (SELECT FROM pay_runs n WHERE n.tenant_id = r.tenant_id AND n.replaces = r.id)';

async function assembled(
  client: PoolClient,
  tenant: string,
  request: RunRequest,
  on?: CalendarDate,
): Promise<(Assembled & { readonly on: CalendarDate }) | Refused> {
  const facts = await runFacts(client, tenant, request.from, request.to, on);
  const run = assembleRun(request, facts);
  return 'refused' in run
    ? { refused: run.refused.map((message) => ({ code: 'not_worked_out', message })), more: 0 }
    : { ...run, on: facts.today };
}

async function earlierRuns(client: PoolClient, tenant: string, { from, to, replaces }: Calculation): Promise<Earlier[]> {
  const { rows } = await client.query<Earlier>(
    `SELECT r.id, r.pay_cycle AS frequency, r.period_from::text AS "from", r.period_to::text AS "to",
       NOT ${notReplaced} AS replaced,
       ARRAY(SELECT p.employment_id::text FROM pay_run_pays p WHERE p.tenant_id = r.tenant_id AND p.run_id = r.id) AS paid
     FROM pay_runs r
     WHERE r.tenant_id = $1 AND (r.id = $4 OR (r.period_from <= $3 AND r.period_to >= $2 AND ${notReplaced}))`,
    [tenant, from, to, replaces ?? null],
  );
  return rows;
}

export function calculateRun(database: Database, actor: Actor, request: Calculation, on?: CalendarDate): Promise<Calculated | Refused> {
  const { tenant, user } = actor;
  return database.withTenant(tenant, async (client) => {
    await locked(client, tenant);
    const notMine = await notAllowed(client, actor, 'pay.run');
    if (notMine) return notMine;
    const run = await assembled(client, tenant, request, on);
    if ('refused' in run) return run;
    const paid = run.pays.map(({ employmentId }) => employmentId);
    const cover = refusedCover({ ...request, paid }, await earlierRuns(client, tenant, request));
    if (cover) return cover;
    const id = randomUUID();
    const { frequency, from, to, payDate, replaces } = request;
    await client.query(
      `INSERT INTO pay_runs (tenant_id, id, pay_cycle, period_from, period_to, pay_date, replaces, without_hours, calculated_on,
         calculated_by, employer_name)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, (SELECT name FROM employer_names WHERE tenant_id = $1 ORDER BY id DESC LIMIT 1))`,
      [tenant, id, frequency, from, to, payDate, replaces ?? null, run.withoutHours, run.on, user],
    );
    for (const { employmentId, pay, hoursIds, leaveIds, alternativeDates } of run.pays) {
      await client.query(
        `INSERT INTO pay_run_pays (tenant_id, run_id, employment_id, pay, hours_ids, leave_ids, alternative_dates)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [tenant, id, employmentId, written(pay), hoursIds, leaveIds, alternativeDates],
      );
    }
    return { id, withoutHours: run.withoutHours };
  });
}

type Waiting = { frequency: PayFrequency; from: string; to: string; payDate: string; calculatedOn: string; calculatedBy: string; withoutHours: string[] };

const comparable = ({ pays, withoutHours }: Assembled) => ({
  withoutHours: [...withoutHours].sort(),
  pays: new Map(pays.map(({ employmentId, ...rest }) => [employmentId, readBack(written(rest))])),
});

async function storedRun(client: PoolClient, tenant: string, id: string, withoutHours: string[]): Promise<Assembled> {
  const { rows } = await client.query<{ employmentId: string; pay: string; hoursIds: string[]; leaveIds: string[]; alternativeDates: CalendarDate[] }>(
    `SELECT employment_id AS "employmentId", pay::text AS pay, hours_ids::text[] AS "hoursIds", leave_ids::text[] AS "leaveIds",
       alternative_dates::text[] AS "alternativeDates"
     FROM pay_run_pays WHERE tenant_id = $1 AND run_id = $2`,
    [tenant, id],
  );
  return { pays: rows.map(({ pay, ...rest }) => ({ ...rest, pay: readBack(pay) })), withoutHours };
}

export function approveRun(database: Database, actor: Actor, id: string): Promise<Refused | undefined> {
  const { tenant, user } = actor;
  return database.withTenant(tenant, async (client) => {
    await locked(client, tenant);
    const notMine = await notAllowed(client, actor, 'pay.approve');
    if (notMine) return notMine;
    const { rows } = await client.query<Waiting>(
      `SELECT r.pay_cycle AS frequency, r.period_from::text AS "from", r.period_to::text AS "to", r.pay_date::text AS "payDate",
         r.calculated_on::text AS "calculatedOn", r.calculated_by AS "calculatedBy",
         r.without_hours::text[] AS "withoutHours"
       FROM pay_runs r
       WHERE r.tenant_id = $1 AND r.id = $2 AND ${notReplaced}
         AND NOT EXISTS (SELECT FROM pay_run_approvals a WHERE a.tenant_id = r.tenant_id AND a.run_id = r.id)`,
      [tenant, id],
    );
    const [waiting] = rows;
    if (!waiting) return refused('not_waiting', 'this run is not waiting for approval: look again');
    const { frequency, from, to, payDate, calculatedOn, calculatedBy, withoutHours } = waiting;
    const own = refusedOwnEntry({
      approver: user,
      enteredBy: calculatedBy,
      othersMayApprove: await othersMayApprove(client, actor, ['pay.approve']),
    });
    if (own) return own;
    const now = await assembled(client, tenant, {
      frequency,
      from: parseDate(from),
      to: parseDate(to),
      payDate: parseDate(payDate),
      anniversaryDayInPeriod: false,
    }, parseDate(calculatedOn));
    if ('refused' in now || !isDeepStrictEqual(comparable(now), comparable(await storedRun(client, tenant, id, withoutHours)))) {
      return refused('changed', 'the records have changed since this was calculated: calculate it again');
    }
    await client.query('INSERT INTO pay_run_approvals (tenant_id, run_id, approved_by, own_entry) VALUES ($1, $2, $3, $4)', [
      tenant,
      id,
      user,
      calculatedBy === user,
    ]);
    await keepJournal(client, tenant, id);
    return undefined;
  });
}
