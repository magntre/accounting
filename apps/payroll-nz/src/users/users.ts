import type { PoolClient } from 'pg';
import { addUser as add, type Issued, type Operator } from '../../../../libs/signin/src/users.ts';
import { refused, type Refused } from '../../../../libs/signin/src/refused.ts';
import type { Role } from '../access/permissions.ts';

export { disableUser, issueCode, listUsers, unlinkUser } from '../../../../libs/signin/src/users.ts';
export type { Issued, Operator } from '../../../../libs/signin/src/users.ts';

async function employerSetUp(client: PoolClient, tenant: string) {
  const { rows } = await client.query('SELECT 1 FROM employers WHERE tenant_id = $1', [tenant]);
  return rows.length ? undefined : refused('no_employer', 'set up the employer first');
}

export function addUser(operator: Operator, user: { name: string; provider: string; role: Role; minutes: number }): Promise<Issued | Refused> {
  return add(operator, user, employerSetUp);
}
