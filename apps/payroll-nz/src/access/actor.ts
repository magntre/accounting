import type { PoolClient } from 'pg';
import { refused, type Refused } from '../../../../libs/signin/src/refused.ts';
import { allowed, type Permission } from './permissions.ts';

export type Actor = { readonly tenant: string; readonly user: string };

export async function notAllowed(client: PoolClient, { tenant, user }: Actor, permission: Permission): Promise<Refused | undefined> {
  const { rows } = await client.query<{ role: string }>(
    'SELECT role FROM users WHERE tenant_id = $1 AND id = $2 AND disabled_at IS NULL',
    [tenant, user],
  );
  return rows[0] && allowed(rows[0].role, permission) ? undefined : refused('not_allowed', 'your user may not do this');
}
