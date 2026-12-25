import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import { csvLine } from '../records/cells.ts';
import { importing, type Refused } from '../records/import.ts';
import { employmentColumns, readEmployments } from './file.ts';
import { planEmployments, type Person, type Stored } from './plan.ts';

export type ImportedEmployments = { added: number; ended: number; unchanged: number } | Refused;

export async function storedEmployments(client: PoolClient, tenant: string): Promise<Stored[]> {
  const { rows } = await client.query<Stored>(
    `SELECT m.id, e.code AS employee, m.role, m.starts::text AS starts, m.ends::text AS ends,
       m.end_reason AS "endReason", m.continues_id AS "continuesId"
     FROM employments m JOIN employees e ON e.tenant_id = m.tenant_id AND e.id = m.employee_id
     WHERE m.tenant_id = $1 ORDER BY e.code, m.starts, m.role`,
    [tenant],
  );
  return rows;
}

export function importEmployments(database: Database, tenant: string, by: string, text: string): Promise<ImportedEmployments> {
  return importing(database, { tenant, by, kind: 'employments', text }, async ({ client, record }) => {
    const file = readEmployments(text);
    if ('refused' in file) return file;
    const people = await client.query<Person & { code: string }>(
      'SELECT code, id, born::text AS born FROM employees WHERE tenant_id = $1',
      [tenant],
    );
    const plan = planEmployments(
      file.values,
      await storedEmployments(client, tenant),
      new Map(people.rows.map((person) => [person.code, person])),
      randomUUID,
    );
    if ('refused' in plan) return plan;
    for (const { kind, employment, personId } of plan.writes) {
      const { id, role, starts, ends, endReason, continuesId } = employment;
      if (kind === 'add') {
        await client.query(
          `INSERT INTO employments (tenant_id, id, employee_id, role, starts, ends, end_reason, continues_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [tenant, id, personId, role, starts, ends, endReason, continuesId],
        );
      } else {
        await client.query('UPDATE employments SET ends = $3, end_reason = $4 WHERE tenant_id = $1 AND id = $2', [
          tenant,
          id,
          ends,
          endReason,
        ]);
      }
    }
    await record(
      plan.writes.map(({ kind, employment, personId }) => ({
        employee: personId,
        employment: employment.id,
        kind: kind === 'add' ? 'employment-added' : 'employment-ended',
        changed: kind === 'add' ? [] : ['ends', 'end_reason'],
      })),
    );
    const added = plan.writes.filter(({ kind }) => kind === 'add').length;
    return { added, ended: plan.writes.length - added, unchanged: plan.unchanged };
  });
}

export async function listEmployments(database: Database, tenant: string): Promise<readonly string[]> {
  const stored = await database.withTenant(tenant, (client) => storedEmployments(client, tenant));
  const byId = new Map(stored.map((employment) => [employment.id, employment]));
  return [
    employmentColumns.join(),
    ...stored.map(({ employee, role, starts, ends, endReason, continuesId }) => {
      const earlier = continuesId ? byId.get(continuesId) : undefined;
      return csvLine([employee, role, starts, ends, endReason, earlier?.role ?? null, earlier?.starts ?? null]);
    }),
  ];
}
