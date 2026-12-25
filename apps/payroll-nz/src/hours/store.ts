import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import { parseDate, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { refused, type Refused } from '../../../../libs/signin/src/refused.ts';
import { notAllowed, type Actor } from '../access/actor.ts';
import { allowed, roles } from '../access/permissions.ts';
import { refusedEntry, refusedOwnEntry, type Entry, type OnRecord } from './rules.ts';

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
};

async function locked(client: PoolClient, tenant: string) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [tenant]);
}

async function onRecord(client: PoolClient, tenant: string, { employmentId, date }: Entry): Promise<OnRecord> {
  const { rows } = await client.query<{
    today: string;
    switches: string | null;
    starts: string | null;
    ends: string | null;
    current: string | null;
  }>(
    `SELECT (now() AT TIME ZONE e.time_zone)::date::text AS today, s.switches_on::text AS switches,
       m.starts::text AS starts, m.ends::text AS ends,
       (SELECT h.id FROM hours h WHERE h.tenant_id = e.tenant_id AND h.employment_id = $2 AND h.worked_on = $3
          AND NOT EXISTS (SELECT FROM hours n WHERE n.tenant_id = h.tenant_id AND n.replaces = h.id)) AS current
     FROM employers e
     LEFT JOIN switches s ON s.tenant_id = e.tenant_id
     LEFT JOIN employments m ON m.tenant_id = e.tenant_id AND m.id = $2
     WHERE e.tenant_id = $1`,
    [tenant, employmentId, date],
  );
  const { today, switches, starts, ends, current } = rows[0]!;
  return {
    today: parseDate(today),
    switchesOn: switches ? parseDate(switches) : undefined,
    employment: starts ? { starts: parseDate(starts), ends: ends ? parseDate(ends) : null } : undefined,
    current: current ?? undefined,
  };
}

export function enterHours(database: Database, actor: Actor, entry: Entry): Promise<{ id: string } | Refused> {
  const { tenant, user } = actor;
  return database.withTenant(tenant, async (client) => {
    await locked(client, tenant);
    const refusal =
      (await notAllowed(client, actor, 'hours.enter')) ?? refusedEntry(entry, await onRecord(client, tenant, entry));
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

async function othersMayApprove(client: PoolClient, { tenant, user }: Actor): Promise<boolean> {
  const approvers = roles.filter((role) => allowed(role, 'hours.approve'));
  const { rows } = await client.query(
    `SELECT 1 FROM users u
     JOIN identities i ON i.tenant_id = u.tenant_id AND i.user_id = u.id AND i.unlinked_at IS NULL
     WHERE u.tenant_id = $1 AND u.id <> $2 AND u.disabled_at IS NULL AND u.role = ANY($3) LIMIT 1`,
    [tenant, user, approvers],
  );
  return rows.length > 0;
}

export function approveHours(database: Database, actor: Actor, ids: readonly string[]): Promise<Refused | undefined> {
  const { tenant, user } = actor;
  return database.withTenant(tenant, async (client) => {
    await locked(client, tenant);
    const forbidden = await notAllowed(client, actor, 'hours.approve');
    if (forbidden) return forbidden;
    const wanted = [...new Set(ids)];
    const { rows } = await client.query<{ enteredBy: string }>(
      `SELECT h.entered_by AS "enteredBy" FROM hours h
       WHERE h.tenant_id = $1 AND h.id = ANY($2::uuid[])
         AND NOT EXISTS (SELECT FROM hours n WHERE n.tenant_id = h.tenant_id AND n.replaces = h.id)
         AND NOT EXISTS (SELECT FROM hours_approvals a WHERE a.tenant_id = h.tenant_id AND a.hours_id = h.id)`,
      [tenant, wanted],
    );
    if (rows.length < wanted.length) {
      return refused('not_waiting', 'some of these hours are no longer waiting for approval: look again');
    }
    const others = await othersMayApprove(client, actor);
    for (const { enteredBy } of rows) {
      const own = refusedOwnEntry({ approver: user, enteredBy, othersMayApprove: others });
      if (own) return own;
    }
    await client.query(
      `INSERT INTO hours_approvals (tenant_id, hours_id, approved_by, own_entry)
       SELECT tenant_id, id, $2, entered_by = $2 FROM hours WHERE tenant_id = $1 AND id = ANY($3::uuid[])`,
      [tenant, user, wanted],
    );
    return undefined;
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
         h.replaces IS NOT NULL AS corrects, a.approved_by AS "approvedBy"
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
