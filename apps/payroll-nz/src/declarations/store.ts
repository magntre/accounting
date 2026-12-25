import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import { nzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import { dollars } from '../compare.ts';
import type { Person } from '../employments/plan.ts';
import { csvLine } from '../records/cells.ts';
import { importing, type Refused } from '../records/import.ts';
import { declarationColumns, electableRates, readDeclarations } from './file.ts';
import { planDeclarations, type Stored } from './plan.ts';

export type ImportedDeclarations = { added: number; unchanged: number } | Refused;

async function storedFor(client: PoolClient, tenant: string): Promise<Stored[]> {
  const { rows } = await client.query<Omit<Stored, 'esctCents'> & { esct: string | null }>(
    `SELECT e.code AS employee, d.dated::text AS dated, d.received::text AS received, d.tax_code AS "taxCode",
       d.kiwisaver, d.kiwisaver_rate AS rate, d.esct_cents::text AS esct
     FROM declarations d JOIN employees e ON e.tenant_id = d.tenant_id AND e.id = d.employee_id
     WHERE d.tenant_id = $1 ORDER BY e.code, d.received`,
    [tenant],
  );
  return rows.map(({ esct, ...declaration }) => ({ ...declaration, esctCents: esct === null ? null : BigInt(esct) }));
}

export function importDeclarations(database: Database, tenant: string, by: string, text: string): Promise<ImportedDeclarations> {
  return importing(database, { tenant, by, kind: 'declarations', text }, async ({ client, today, begin }) => {
    const file = readDeclarations(text, today);
    if ('refused' in file) return file;
    const people = await client.query<Person & { code: string }>(
      'SELECT code, id, born::text AS born FROM employees WHERE tenant_id = $1',
      [tenant],
    );
    const plan = planDeclarations(
      file.values,
      await storedFor(client, tenant),
      new Map(people.rows.map((person) => [person.code, person])),
      electableRates(today),
    );
    if ('refused' in plan) return plan;
    if (plan.writes.length) {
      const importId = await begin();
      for (const { declaration, personId } of plan.writes) {
        const { received, dated, taxCode, kiwisaver, rate, esctCents } = declaration;
        await client.query(
          `INSERT INTO declarations
             (tenant_id, employee_id, received, dated, import_id, tax_code, kiwisaver, kiwisaver_rate, esct_cents)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [tenant, personId, received, dated, importId, taxCode, kiwisaver, rate, esctCents?.toString() ?? null],
        );
      }
    }
    return { added: plan.writes.length, unchanged: plan.unchanged };
  });
}

export async function listDeclarations(database: Database, tenant: string): Promise<readonly string[]> {
  const stored = await database.withTenant(tenant, (client) => storedFor(client, tenant));
  return [
    declarationColumns.join(),
    ...stored.map(({ employee, dated, received, taxCode, kiwisaver, rate, esctCents }) =>
      csvLine([employee, dated, received, taxCode, kiwisaver, rate, esctCents === null ? null : dollars(nzd(esctCents))]),
    ),
  ];
}
