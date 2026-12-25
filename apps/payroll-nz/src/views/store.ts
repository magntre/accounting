import type { Database } from '../../../../libs/database/src/database.ts';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { Actor } from '../access/actor.ts';
import type { Permission, Role } from '../access/permissions.ts';
import { othersMayApprove } from '../days/store.ts';
import { storedSwitch } from '../opening-pay/store.ts';
import type { Employment, Viewing } from './shared.ts';

export function viewingOf(database: Database, actor: Actor, role: Role, approving: readonly Permission[]): Promise<Viewing> {
  const { tenant, user } = actor;
  return database.withTenant(tenant, async (client) => {
    const employer = await client.query<{ today: string }>(
      'SELECT (now() AT TIME ZONE time_zone)::date::text AS today FROM employers WHERE tenant_id = $1',
      [tenant],
    );
    const employments = await client.query<Employment>(
      `SELECT m.id, e.code AS employee, e.name, m.role, m.starts::text AS starts, m.ends::text AS ends
       FROM employments m JOIN employees e ON e.tenant_id = m.tenant_id AND e.id = m.employee_id
       WHERE m.tenant_id = $1 ORDER BY e.code, m.starts, m.role`,
      [tenant],
    );
    const users = await client.query<{ id: string; name: string }>('SELECT id, name FROM users WHERE tenant_id = $1', [tenant]);
    return {
      viewer: { user, role },
      today: parseDate(employer.rows[0]!.today),
      switchesOn: (await storedSwitch(client, tenant)) ?? undefined,
      employments: employments.rows,
      names: new Map(users.rows.map(({ id, name }) => [id, name])),
      othersMayApprove: await othersMayApprove(client, actor, approving),
    };
  });
}
