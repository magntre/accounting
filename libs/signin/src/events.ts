import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';

export type Actor = { user: string } | { operator: string };
export type SignInAction =
  | 'user_added'
  | 'code_issued'
  | 'linked'
  | 'unlinked'
  | 'disabled'
  | 'signed_in'
  | 'signed_out'
  | 'change_confirmed'
  | 'refused';

export type Event<A extends string = SignInAction> = { tenant: string; at: Date; by: Actor; action: A; subject?: string; reason?: string };

export async function record<A extends string = SignInAction>(
  client: PoolClient,
  { tenant, at, by, action, subject, reason }: Event<NoInfer<A>>,
): Promise<void> {
  await client.query(
    'INSERT INTO events (tenant_id, id, at, user_id, operator, action, subject, reason) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
    [tenant, randomUUID(), at, 'user' in by ? by.user : null, 'operator' in by ? by.operator : null, action, subject, reason],
  );
}
