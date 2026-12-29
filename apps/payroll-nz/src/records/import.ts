import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import { parseDate, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';

export type Refused = { readonly refused: readonly string[] };

export type Change = {
  readonly employee: string;
  readonly employment?: string;
  readonly kind: 'employee-added' | 'employee-changed' | 'employment-added' | 'employment-ended';
  readonly changed: readonly string[];
};

export type Replaced = {
  readonly employee: string;
  readonly employment?: string;
  readonly born?: string;
  readonly ends?: string;
  readonly endReason?: string | null;
};

export type Importing = {
  readonly client: PoolClient;
  readonly today: CalendarDate;
  readonly begin: () => Promise<string>;
  readonly record: (changes: readonly Change[], replaced?: readonly Replaced[]) => Promise<void>;
};

export async function todayFor(client: PoolClient, tenant: string): Promise<CalendarDate | undefined> {
  const { rows } = await client.query<{ today: string }>(
    'SELECT (now() AT TIME ZONE time_zone)::date::text AS today FROM employers WHERE tenant_id = $1',
    [tenant],
  );
  return rows[0] && parseDate(rows[0].today);
}

export async function importing<Result>(
  database: Database,
  { tenant, by, kind, text }: { tenant: string; by: string; kind: 'employees' | 'employments' | 'declarations' | 'terms' | 'opening-pay' | 'opening-days' | 'opening-leave'; text: string },
  act: (importing: Importing) => Promise<Result>,
): Promise<Result | Refused> {
  if (!/^[^\p{Cc}]{1,100}$/u.test(by)) return { refused: ['say who is importing, in at most 100 characters'] };
  return database.withTenant(tenant, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [tenant]);
    const today = await todayFor(client, tenant);
    if (!today) return { refused: ['set up the employer first'] };
    const begin = async () => {
      const id = randomUUID();
      await client.query('INSERT INTO imports (tenant_id, id, kind, sha256, imported_by, imported_at) VALUES ($1, $2, $3, $4, $5, clock_timestamp())', [
        tenant,
        id,
        kind,
        createHash('sha256').update(text).digest('hex'),
        by,
      ]);
      return id;
    };
    const record = async (changes: readonly Change[], replaced: readonly Replaced[] = []) => {
      if (!changes.length) return;
      const id = await begin();
      for (const change of changes) {
        await client.query(
          'INSERT INTO employee_events (tenant_id, import_id, employee_id, employment_id, kind, changed) VALUES ($1, $2, $3, $4, $5, $6)',
          [tenant, id, change.employee, change.employment ?? null, change.kind, change.changed],
        );
      }
      for (const { employee, employment, born, ends, endReason } of replaced) {
        await client.query(
          'INSERT INTO replaced_values (tenant_id, import_id, employee_id, employment_id, born, ends, end_reason) VALUES ($1, $2, $3, $4, $5, $6, $7)',
          [tenant, id, employee, employment ?? null, born ?? null, ends ?? null, endReason ?? null],
        );
      }
    };
    return act({ client, today, begin, record });
  });
}
