import { randomUUID } from 'node:crypto';
import type { Database } from '../../../../libs/database/src/database.ts';
import type { CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { Refused } from '../../../../libs/signin/src/refused.ts';
import { notAllowed, type Actor } from '../access/actor.ts';
import { approve, locked, onRecord } from '../days/store.ts';
import { refusedEntry, type Entry } from './rules.ts';

export type Recorded = {
  readonly id: string;
  readonly employmentId: string;
  readonly employee: string;
  readonly role: string;
  readonly date: CalendarDate;
  readonly ordinaryHundredths: bigint;
  readonly overtimeHundredths: bigint;
  readonly enteredBy: string;
  readonly corrects: boolean;
  readonly approvedBy: string | null;
  readonly noOvertimeRate: boolean;
};

export function enterHours(database: Database, actor: Actor, entry: Entry): Promise<{ id: string } | Refused> {
  const { tenant, user } = actor;
  return database.withTenant(tenant, async (client) => {
    await locked(client, tenant);
    const refusal =
      (await notAllowed(client, actor, 'hours.enter')) ?? refusedEntry(entry, await onRecord(client, tenant, 'hours', entry));
    if (refusal) return refusal;
    const id = randomUUID();
    await client.query(
      `INSERT INTO hours (tenant_id, id, employment_id, worked_on, replaces, ordinary_hundredths, overtime_hundredths, entered_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        tenant,
        id,
        entry.employmentId,
        entry.date,
        entry.replaces ?? null,
        entry.ordinaryHundredths.toString(),
        entry.overtimeHundredths.toString(),
        user,
      ],
    );
    return { id };
  });
}

export function approveHours(database: Database, actor: Actor, ids: readonly string[]): Promise<Refused | undefined> {
  return database.withTenant(actor.tenant, async (client) => {
    await locked(client, actor.tenant);
    return (await notAllowed(client, actor, 'hours.approve')) ?? approve(client, actor, 'hours', ids, ['hours.approve']);
  });
}

type Row = Omit<Recorded, 'ordinaryHundredths' | 'overtimeHundredths'> & { ordinary: number; overtime: number };

export function listHours(
  database: Database,
  actor: Actor,
  { from, to }: { from: CalendarDate; to: CalendarDate },
): Promise<readonly Recorded[] | Refused> {
  return database.withTenant(actor.tenant, async (client) => {
    const forbidden = await notAllowed(client, actor, 'hours.read');
    if (forbidden) return forbidden;
    const { rows } = await client.query<Row>(
      `SELECT h.id, h.employment_id AS "employmentId", e.code AS employee, m.role, h.worked_on::text AS date,
         h.ordinary_hundredths AS ordinary, h.overtime_hundredths AS overtime, h.entered_by AS "enteredBy",
         h.replaces IS NOT NULL AS corrects, a.approved_by AS "approvedBy",
         h.overtime_hundredths > 0 AND COALESCE(
           (SELECT t.overtime_rate_cents IS NULL FROM terms t
            WHERE t.tenant_id = h.tenant_id AND t.employment_id = h.employment_id AND t.dated <= h.worked_on
            ORDER BY t.dated DESC LIMIT 1), false) AS "noOvertimeRate"
       FROM hours h
       JOIN employments m ON m.tenant_id = h.tenant_id AND m.id = h.employment_id
       JOIN employees e ON e.tenant_id = m.tenant_id AND e.id = m.employee_id
       LEFT JOIN hours_approvals a ON a.tenant_id = h.tenant_id AND a.hours_id = h.id
       WHERE h.tenant_id = $1 AND h.worked_on BETWEEN $2 AND $3
         AND NOT EXISTS (SELECT FROM hours n WHERE n.tenant_id = h.tenant_id AND n.replaces = h.id)
       ORDER BY e.code, m.starts, m.role, h.worked_on`,
      [actor.tenant, from, to],
    );
    return rows.map(({ ordinary, overtime, ...row }) => ({
      ...row,
      ordinaryHundredths: BigInt(ordinary),
      overtimeHundredths: BigInt(overtime),
    }));
  });
}
