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

export type Event<A extends string = SignInAction> = { tenant: string; at: Date; by: Actor; action: A; subject?: string; of?: string; assistant?: string; reason?: string };

export async function record<A extends string = SignInAction>(
  client: PoolClient,
  { tenant, at, by, action, subject, of, assistant, reason }: Event<NoInfer<A>>,
): Promise<void> {
  const row = {
    tenant_id: tenant,
    id: randomUUID(),
    at,
    user_id: 'user' in by ? by.user : null,
    operator: 'operator' in by ? by.operator : null,
    action,
    subject,
    reason,
    ...(of && { of_user: of }),
    ...(assistant && { assistant_id: assistant }),
  };
  const values = Object.values(row);
  await client.query(
    `INSERT INTO events (${Object.keys(row).join(', ')}) VALUES (${values.map((_, index) => `$${index + 1}`).join(', ')})`,
    values,
  );
}
