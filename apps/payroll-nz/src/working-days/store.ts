import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import { parseDate, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { refused, type Refused } from '../../../../libs/signin/src/refused.ts';
import { notAllowed, type Actor } from '../access/actor.ts';
import { runFacts } from '../runs/facts.ts';
import { hasSickDay } from '../runs/paid-leave.ts';
import { locked } from '../days/store.ts';
import { proposed, refusedAnswer, refusedPartDay, sameWeekdaysBefore, working, type Answer, type Recorded, type WorkingDay } from './rules.ts';

async function onRecord(client: PoolClient, tenant: string, employmentId: string, date: CalendarDate) {
  const { rows } = await client.query<{
    today: string;
    switches: string | null;
    starts: string | null;
    ends: string | null;
    workPattern: string | null;
  }>(
    `SELECT (now() AT TIME ZONE e.time_zone)::date::text AS today, s.switches_on::text AS switches,
       m.starts::text AS starts, m.ends::text AS ends,
       (SELECT t.work_pattern FROM terms t WHERE t.tenant_id = e.tenant_id AND t.employment_id = $2 AND t.dated <= $3
          ORDER BY t.dated DESC LIMIT 1) AS "workPattern"
     FROM employers e
     LEFT JOIN switches s ON s.tenant_id = e.tenant_id
     LEFT JOIN employments m ON m.tenant_id = e.tenant_id AND m.id = $2
     WHERE e.tenant_id = $1`,
    [tenant, employmentId, date],
  );
  const answers = await client.query<Recorded>(
    `SELECT d.id, d.working, d.pay_hundredths::text AS "payHundredths", d.average_pay AS "averagePay", d.overtime_hundredths::text AS "overtimeHundredths", d.part_day AS "partDay", d.reason, u.name AS "confirmedBy", d.confirmed_at AS "confirmedAt"
     FROM working_day_answers d JOIN users u ON u.tenant_id = d.tenant_id AND u.id = d.confirmed_by
     WHERE d.tenant_id = $1 AND d.employment_id = $2 AND d.day = $3
       AND NOT EXISTS (SELECT FROM working_day_answers n WHERE n.tenant_id = d.tenant_id AND n.replaces = d.id)`,
    [tenant, employmentId, date],
  );
  const { today, switches, starts, ends, workPattern } = rows[0]!;
  return {
    today: parseDate(today),
    switchesOn: switches ? parseDate(switches) : undefined,
    employment: starts ? { starts: parseDate(starts), ends: ends ? parseDate(ends) : null } : undefined,
    workPattern: workPattern ?? undefined,
    answer: answers.rows[0],
  };
}

async function partWorked(client: PoolClient, tenant: string, employmentId: string, date: CalendarDate) {
  const current = (records: 'hours' | 'leave', day: 'worked_on' | 'taken_on', counts: string) =>
    `EXISTS (SELECT FROM ${records} r WHERE r.tenant_id = $1 AND r.employment_id = $2 AND r.${day} = $3 AND ${counts}
       AND NOT EXISTS (SELECT FROM ${records} n WHERE n.tenant_id = r.tenant_id AND n.replaces = r.id))`;
  const { rows } = await client.query<{ part: boolean }>(
    `SELECT ${current('hours', 'worked_on', 'r.ordinary_hundredths + r.overtime_hundredths > 0')}
       AND ${current('leave', 'taken_on', "r.kind = 'sick' AND r.hours_hundredths > 0")} AS part`,
    [tenant, employmentId, date],
  );
  if (!rows[0]!.part) return null;
  const { employments, today, switchesOn } = await runFacts(client, tenant, date, date);
  const employed = employments.find(({ id }) => id === employmentId)!;
  const request = { frequency: 'weekly' as const, from: date, to: date, payDate: date, anniversaryDayInPeriod: false };
  return { sickDay: hasSickDay(employed, date, { request, today, switchesOn }) };
}

async function workedOn(client: PoolClient, tenant: string, employmentId: string, days: readonly CalendarDate[]) {
  const current = (records: 'hours' | 'leave', day: 'worked_on' | 'taken_on', counts: string) =>
    `SELECT r.${day}::text AS date FROM ${records} r
     WHERE r.tenant_id = $1 AND r.employment_id = $2 AND r.${day} = ANY($3::date[]) AND ${counts}
       AND EXISTS (SELECT FROM ${records}_approvals a WHERE a.tenant_id = r.tenant_id AND a.${records}_id = r.id)
       AND NOT EXISTS (SELECT FROM ${records} n WHERE n.tenant_id = r.tenant_id AND n.replaces = r.id)`;
  const { rows } = await client.query<{ date: string }>(
    `${current('hours', 'worked_on', 'r.ordinary_hundredths + r.overtime_hundredths > 0')}
     UNION ${current('leave', 'taken_on', "r.hours_hundredths > 0 AND r.kind <> 'unpaid'")}
     UNION SELECT worked_on::text FROM opening_days WHERE tenant_id = $1 AND employment_id = $2 AND worked_on = ANY($3::date[])`,
    [tenant, employmentId, days],
  );
  return new Set(rows.map(({ date }) => parseDate(date)));
}

export function workingDay(
  database: Database,
  actor: Actor,
  { employmentId, date }: Pick<Answer, 'employmentId' | 'date'>,
): Promise<WorkingDay | Refused> {
  const { tenant } = actor;
  return database.withTenant(tenant, async (client) => {
    const forbidden = await notAllowed(client, actor, 'leave.approve');
    if (forbidden) return forbidden;
    const { employment, today, workPattern, answer } = await onRecord(client, tenant, employmentId, date);
    if (!employment) return refused('unknown_employment', 'there is no such employment');
    const worked = await workedOn(client, tenant, employmentId, sameWeekdaysBefore(date));
    const proposal = proposed(date, { workPattern, starts: employment.starts, today, worked });
    const part = await partWorked(client, tenant, employmentId, date);
    return { proposal, answer: answer ?? null, working: working(proposal, answer?.working) ?? null, partWorked: part };
  });
}

export function answerWorkingDay(database: Database, actor: Actor, answer: Answer): Promise<{ id: string } | Refused> {
  const { tenant, user } = actor;
  return database.withTenant(tenant, async (client) => {
    await locked(client, tenant);
    const forbidden = await notAllowed(client, actor, 'leave.approve');
    if (forbidden) return forbidden;
    const held = await onRecord(client, tenant, answer.employmentId, answer.date);
    const refusal = refusedAnswer(answer, { ...held, current: held.answer?.id });
    if (refusal) return refusal;
    const unfit = answer.partDay !== undefined && refusedPartDay(answer.partDay, await partWorked(client, tenant, answer.employmentId, answer.date));
    if (unfit) return unfit;
    const id = randomUUID();
    await client.query(
      `INSERT INTO working_day_answers (tenant_id, id, employment_id, day, replaces, working, reason, confirmed_by,
         pay_hundredths, average_pay, overtime_hundredths, part_day)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [tenant, id, answer.employmentId, answer.date, answer.replaces ?? null, answer.working, answer.reason.trim(), user,
        answer.payHundredths ?? null, answer.averagePay ?? false, answer.overtimeHundredths ?? null, answer.partDay ?? null],
    );
    return { id };
  });
}
