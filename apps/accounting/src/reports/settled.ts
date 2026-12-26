import type { Database } from '../database/database.ts';

export const mismarked = `SELECT id, settled_on::text AS marked, settled_day(documents)::text AS day FROM documents
  WHERE tenant_id = $1 AND settled_on IS DISTINCT FROM settled_day(documents) ORDER BY id LIMIT 100`;

export type Mismarked = { id: string; marked: string | null; day: string | null };

export const settledCheck = (database: Database, tenant: string) =>
  database.withTenant(tenant, async (client) => {
    await client.query("SET LOCAL statement_timeout = '5min'");
    return (await client.query<Mismarked>(mismarked, [tenant])).rows;
  });
