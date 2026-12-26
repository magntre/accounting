import type { PoolClient } from 'pg';

export async function closedThrough(client: PoolClient, tenant: string): Promise<string> {
  const { rows } = await client.query<{ through: string | null }>(
    'SELECT to_date::text AS through FROM book_closes WHERE tenant_id = $1 ORDER BY seq DESC LIMIT 1',
    [tenant],
  );
  return rows.at(0)?.through ?? '';
}

export const laterLock = (one: string, other: string) => (one > other ? one : other);
