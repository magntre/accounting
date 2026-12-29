import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import { storedEmployments } from '../employments/store.ts';

export type PersonRow = {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly born: string;
  readonly ird: string;
  readonly irdLastDigits: string | null;
  readonly irdReference: string | null;
  readonly bank: string;
  readonly bankLastDigits: string | null;
  readonly bankReference: string | null;
  readonly declared: boolean;
};

export type Held = { readonly people: readonly PersonRow[]; readonly employments: Awaited<ReturnType<typeof storedEmployments>>; readonly withTerms: ReadonlySet<string> };

export function readPeople(database: Database, tenant: string): Promise<Held> {
  return database.withTenant(tenant, async (client: PoolClient) => {
    const people = await client.query<PersonRow>(
      `SELECT e.id, e.code, e.name, e.born::text, e.ird_state AS ird, e.ird_last_digits AS "irdLastDigits", e.ird_reference AS "irdReference",
         e.bank_state AS bank, e.bank_last_digits AS "bankLastDigits", e.bank_reference AS "bankReference",
         EXISTS (SELECT FROM declarations d WHERE d.tenant_id = e.tenant_id AND d.employee_id = e.id) AS declared
       FROM employees e WHERE e.tenant_id = $1 ORDER BY e.code`,
      [tenant],
    );
    const terms = await client.query<{ id: string }>('SELECT DISTINCT employment_id AS id FROM terms WHERE tenant_id = $1', [tenant]);
    return { people: people.rows, employments: await storedEmployments(client, tenant), withTerms: new Set(terms.rows.map(({ id }) => id)) };
  });
}
