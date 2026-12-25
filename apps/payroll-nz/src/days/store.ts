import type { PoolClient } from 'pg';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { refused, type Refused } from '../../../../libs/signin/src/refused.ts';
import type { Actor } from '../access/actor.ts';
import { allowed, roles, type Permission } from '../access/permissions.ts';
import { refusedOwnEntry, type Day, type OnRecord } from './rules.ts';

const days = { hours: 'worked_on', leave: 'taken_on' } as const;

export type Records = keyof typeof days;

export async function locked(client: PoolClient, tenant: string) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [tenant]);
}

export async function onRecord(client: PoolClient, tenant: string, records: Records, { employmentId, date }: Day): Promise<OnRecord> {
  const { rows } = await client.query<{
    today: string;
    switches: string | null;
    starts: string | null;
    ends: string | null;
    current: string | null;
  }>(
    `SELECT (now() AT TIME ZONE e.time_zone)::date::text AS today, s.switches_on::text AS switches,
       m.starts::text AS starts, m.ends::text AS ends,
       (SELECT r.id FROM ${records} r WHERE r.tenant_id = e.tenant_id AND r.employment_id = $2 AND r.${days[records]} = $3
          AND NOT EXISTS (SELECT FROM ${records} n WHERE n.tenant_id = r.tenant_id AND n.replaces = r.id)) AS current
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

export async function othersMayApprove(client: PoolClient, { tenant, user }: Actor, needed: readonly Permission[]) {
  const approvers = roles.filter((role) => needed.every((permission) => allowed(role, permission)));
  const { rows } = await client.query(
    `SELECT 1 FROM users u
     JOIN identities i ON i.tenant_id = u.tenant_id AND i.user_id = u.id AND i.unlinked_at IS NULL
     WHERE u.tenant_id = $1 AND u.id <> $2 AND u.disabled_at IS NULL AND u.role = ANY($3) LIMIT 1`,
    [tenant, user, approvers],
  );
  return rows.length > 0;
}

export async function approve(
  client: PoolClient,
  actor: Actor,
  records: Records,
  ids: readonly string[],
  needed: readonly Permission[],
): Promise<Refused | undefined> {
  const { tenant, user } = actor;
  const approvals = `${records}_approvals`;
  const wanted = [...new Set(ids)];
  const { rows } = await client.query<{ enteredBy: string }>(
    `SELECT r.entered_by AS "enteredBy" FROM ${records} r
     WHERE r.tenant_id = $1 AND r.id = ANY($2::uuid[])
       AND NOT EXISTS (SELECT FROM ${records} n WHERE n.tenant_id = r.tenant_id AND n.replaces = r.id)
       AND NOT EXISTS (SELECT FROM ${approvals} a WHERE a.tenant_id = r.tenant_id AND a.${records}_id = r.id)`,
    [tenant, wanted],
  );
  if (rows.length < wanted.length) {
    return refused('not_waiting', 'some of these are no longer waiting for approval: look again');
  }
  const others = await othersMayApprove(client, actor, needed);
  for (const { enteredBy } of rows) {
    const own = refusedOwnEntry({ approver: user, enteredBy, othersMayApprove: others });
    if (own) return own;
  }
  await client.query(
    `INSERT INTO ${approvals} (tenant_id, ${records}_id, approved_by, own_entry)
     SELECT tenant_id, id, $2, entered_by = $2 FROM ${records} WHERE tenant_id = $1 AND id = ANY($3::uuid[])`,
    [tenant, user, wanted],
  );
  return undefined;
}
