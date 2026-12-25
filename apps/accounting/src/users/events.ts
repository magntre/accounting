import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';

export type Actor = { user: string } | { operator: string };
export type Action =
  | 'user_added'
  | 'code_issued'
  | 'linked'
  | 'unlinked'
  | 'disabled'
  | 'signed_in'
  | 'signed_out'
  | 'refused'
  | 'chart_imported'
  | 'opening_submitted'
  | 'tax_set'
  | 'role_set'
  | 'feed_bound'
  | 'feed_unbound'
  | 'coded'
  | 'undone'
  | 'items_imported'
  | 'item_removed'
  | 'rates_imported'
  | 'line_same'
  | 'line_different';

export type Event = { tenant: string; at: Date; by: Actor; action: Action; subject?: string; reason?: string };

export async function record(client: PoolClient, { tenant, at, by, action, subject, reason }: Event): Promise<void> {
  await client.query(
    'INSERT INTO events (tenant_id, id, at, user_id, operator, action, subject, reason) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
    [tenant, randomUUID(), at, 'user' in by ? by.user : null, 'operator' in by ? by.operator : null, action, subject, reason],
  );
}
