import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { PartDay } from '../../../../libs/payroll-nz/src/nz/calc/pay-run.ts';
import type { Database } from '../../../../libs/database/src/database.ts';
import type { CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { refused, type Refused } from '../../../../libs/signin/src/refused.ts';
import { notAllowed, type Actor } from '../access/actor.ts';
import { approve, locked, onRecord } from '../days/store.ts';
import { isSensitive, leaveKinds, refusedEntry, shownAs, type Entry, type Kind, type Recorded } from './rules.ts';

const forOwner = () => refused('for_owner', 'this leave is for an owner to sort out');

async function anySensitive(client: PoolClient, tenant: string, ids: readonly (string | undefined)[]) {
  const { rows } = await client.query(
    'SELECT 1 FROM leave WHERE tenant_id = $1 AND id = ANY($2::uuid[]) AND kind = ANY($3) LIMIT 1',
    [tenant, ids.filter(Boolean), leaveKinds.filter(isSensitive)],
  );
  return rows.length > 0;
}

export function enterLeave(database: Database, actor: Actor, entry: Entry): Promise<{ id: string } | Refused> {
  const { tenant, user } = actor;
  return database.withTenant(tenant, async (client) => {
    await locked(client, tenant);
    const forbidden = await notAllowed(client, actor, 'leave.enter');
    if (forbidden) return forbidden;
    const sensitive = isSensitive(entry.kind) || (await anySensitive(client, tenant, [entry.replaces]));
    if (sensitive && (await notAllowed(client, actor, 'leave.sensitive'))) return forOwner();
    const refusal = refusedEntry(entry, await onRecord(client, tenant, 'leave', entry));
    if (refusal) return refusal;
    const id = randomUUID();
    await client.query(
      `INSERT INTO leave (tenant_id, id, employment_id, taken_on, replaces, kind, hours_hundredths, entered_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [tenant, id, entry.employmentId, entry.date, entry.replaces ?? null, entry.kind, entry.hoursHundredths.toString(), user],
    );
    return { id };
  });
}

export function approveLeave(database: Database, actor: Actor, ids: readonly string[]): Promise<Refused | undefined> {
  return database.withTenant(actor.tenant, async (client) => {
    await locked(client, actor.tenant);
    const forbidden = await notAllowed(client, actor, 'leave.approve');
    if (forbidden) return forbidden;
    if (!(await anySensitive(client, actor.tenant, ids))) return approve(client, actor, 'leave', ids, ['leave.approve']);
    if (await notAllowed(client, actor, 'leave.sensitive')) return forOwner();
    return approve(client, actor, 'leave', ids, ['leave.approve', 'leave.sensitive']);
  });
}

type Row = Omit<Extract<Recorded, { kind: Kind }>, 'hoursHundredths'> & { hundredths: number };

export function listLeave(
  database: Database,
  actor: Actor,
  { from, to }: { from: CalendarDate; to: CalendarDate },
): Promise<readonly Recorded[] | Refused> {
  return database.withTenant(actor.tenant, async (client) => {
    const forbidden = await notAllowed(client, actor, 'leave.read');
    if (forbidden) return forbidden;
    const seesAll = !(await notAllowed(client, actor, 'leave.sensitive'));
    const seesChoice = !(await notAllowed(client, actor, 'leave.approve'));
    const { rows } = await client.query<Row & { partDay: PartDay | null }>(
      `SELECT CASE WHEN $4 AND l.kind = 'sick' AND EXISTS (SELECT FROM hours h
           WHERE h.tenant_id = l.tenant_id AND h.employment_id = l.employment_id AND h.worked_on = l.taken_on
             AND h.ordinary_hundredths + h.overtime_hundredths > 0
             AND NOT EXISTS (SELECT FROM hours n WHERE n.tenant_id = h.tenant_id AND n.replaces = h.id)) THEN (SELECT d.part_day FROM working_day_answers d
           WHERE d.tenant_id = l.tenant_id AND d.employment_id = l.employment_id AND d.day = l.taken_on
             AND NOT EXISTS (SELECT FROM working_day_answers n WHERE n.tenant_id = d.tenant_id AND n.replaces = d.id)) END AS "partDay",
         l.id, l.employment_id AS "employmentId", e.code AS employee, m.role, l.taken_on::text AS date, l.kind,
         l.hours_hundredths AS hundredths, l.entered_by AS "enteredBy", l.replaces IS NOT NULL AS corrects,
         a.approved_by AS "approvedBy"
       FROM leave l
       JOIN employments m ON m.tenant_id = l.tenant_id AND m.id = l.employment_id
       JOIN employees e ON e.tenant_id = m.tenant_id AND e.id = m.employee_id
       LEFT JOIN leave_approvals a ON a.tenant_id = l.tenant_id AND a.leave_id = l.id
       WHERE l.tenant_id = $1 AND l.taken_on BETWEEN $2 AND $3
         AND NOT EXISTS (SELECT FROM leave n WHERE n.tenant_id = l.tenant_id AND n.replaces = l.id)
       ORDER BY e.code, m.starts, m.role, l.taken_on`,
      [actor.tenant, from, to, seesChoice],
    );
    return rows.map(({ hundredths, partDay, ...record }) =>
      shownAs({ ...record, hoursHundredths: BigInt(hundredths), ...(partDay && { partDay }) }, seesAll));
  });
}
