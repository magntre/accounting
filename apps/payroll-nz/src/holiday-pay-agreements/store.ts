import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import type { CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { refused, type Refused } from '../../../../libs/signin/src/refused.ts';
import { notAllowed, type Actor } from '../access/actor.ts';
import { locked } from '../days/store.ts';

export type Agreement = {
  readonly id: string;
  readonly agreedOn: CalendarDate | null;
  readonly recordedBy: string;
  readonly recordedAt: Date;
};

export type Change = { readonly employmentId: string; readonly agreedOn: CalendarDate | null; readonly replaces?: string };

async function onRecord(client: PoolClient, tenant: string, employmentId: string) {
  const employment = await client.query<{ today: string }>(
    `SELECT (now() AT TIME ZONE e.time_zone)::date::text AS today
     FROM employers e JOIN employments m ON m.tenant_id = e.tenant_id AND m.id = $2 WHERE e.tenant_id = $1`,
    [tenant, employmentId],
  );
  const current = await client.query<Agreement>(
    `SELECT a.id, a.agreed_on::text AS "agreedOn", u.name AS "recordedBy", a.recorded_at AS "recordedAt"
     FROM holiday_pay_agreements a JOIN users u ON u.tenant_id = a.tenant_id AND u.id = a.recorded_by
     WHERE a.tenant_id = $1 AND a.employment_id = $2
       AND NOT EXISTS (SELECT FROM holiday_pay_agreements n WHERE n.tenant_id = a.tenant_id AND n.replaces = a.id)`,
    [tenant, employmentId],
  );
  return { today: employment.rows[0]?.today, current: current.rows[0] };
}

const unknown = () => refused('unknown_employment', 'there is no such employment');

export function holidayPayAgreement(database: Database, actor: Actor, employmentId: string): Promise<{ agreement: Agreement | null } | Refused> {
  const { tenant } = actor;
  return database.withTenant(tenant, async (client) => {
    const forbidden = await notAllowed(client, actor, 'pay.read');
    if (forbidden) return forbidden;
    const { today, current } = await onRecord(client, tenant, employmentId);
    return today === undefined ? unknown() : { agreement: current ?? null };
  });
}

export function recordHolidayPayAgreement(database: Database, actor: Actor, change: Change): Promise<{ id: string } | Refused> {
  const { tenant, user } = actor;
  const { employmentId, agreedOn, replaces } = change;
  return database.withTenant(tenant, async (client) => {
    await locked(client, tenant);
    const forbidden = await notAllowed(client, actor, 'pay.approve');
    if (forbidden) return forbidden;
    const { today, current } = await onRecord(client, tenant, employmentId);
    if (today === undefined) return unknown();
    if (replaces !== current?.id) {
      return replaces === undefined
        ? refused('already_recorded', 'an agreement is on record already: change it instead')
        : refused('not_current', 'this has been changed since: look again');
    }
    if (agreedOn === null && !current?.agreedOn) return refused('no_agreement', 'there is no agreement to withdraw');
    if (agreedOn !== null && agreedOn > today) return refused('not_yet', 'the day of the agreement has not come yet');
    const id = randomUUID();
    await client.query(
      `INSERT INTO holiday_pay_agreements (tenant_id, id, employment_id, replaces, agreed_on, recorded_by)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [tenant, id, employmentId, replaces ?? null, agreedOn, user],
    );
    return { id };
  });
}
