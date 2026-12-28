import type { PoolClient } from 'pg';
import { refused } from '../refusal.ts';

export const notListed = () =>
  refused({ code: 'dealt_already', message: 'this refused line can no longer be booked again or marked as dealt with' });

export const bookedAnew = (row: string) => `EXISTS (SELECT FROM refused_dealt z
  WHERE z.tenant_id = ${row}.tenant_id AND z.posting_id = ${row}.posting_id AND z.again_posting_id IS NOT NULL)`;

export const dealtWith = (row: string) => `EXISTS (SELECT FROM refused_dealt z
  WHERE z.tenant_id = ${row}.tenant_id AND z.posting_id = ${row}.posting_id)`;

export async function bookedAgain(client: PoolClient, tenant: string, posting: string): Promise<boolean> {
  const { rowCount } = await client.query(
    'SELECT FROM refused_dealt WHERE tenant_id = $1 AND posting_id = $2 AND again_posting_id IS NOT NULL',
    [tenant, posting],
  );
  return rowCount === 1;
}

export async function tookOff(client: PoolClient, tenant: string, posting: string, again: string): Promise<boolean> {
  const { rowCount } = await client.query(
    'SELECT FROM refused_dealt WHERE tenant_id = $1 AND posting_id = $2 AND again_posting_id = $3',
    [tenant, posting, again],
  );
  return rowCount === 1;
}

export async function replace(
  client: PoolClient,
  tenant: string,
  { posting, again, user, now }: { posting: string; again: string; user: string; now: Date },
): Promise<void> {
  await client.query(
    'INSERT INTO refused_dealt (tenant_id, posting_id, again_posting_id, user_id, at) VALUES ($1, $2, $3, $4, $5)',
    [tenant, posting, again, user, now],
  );
}
