import { current, listed, uncoded, waiting } from '../bank/views.ts';
import type { Database } from '../database/database.ts';

export const linesNotCoded = `SELECT count(*)::int AS lines
   FROM ${listed}
  WHERE v.tenant_id = $1 AND ${current} AND l.removed_at IS NULL AND ((${uncoded}) OR (${waiting}))
    AND v.line_date <= $2 AND ($3::date IS NULL OR v.line_date >= $3) AND ($4::text IS NULL OR b.currency = $4)`;

export function notCoded(database: Database, tenant: string, to: string, from: string | null = null): Promise<number> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ lines: number }>(linesNotCoded, [tenant, to, from, null]);
    return rows[0].lines;
  });
}
