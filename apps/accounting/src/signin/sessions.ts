import { createHash, randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import { record } from '../users/events.ts';
import type { SessionLimits } from './settings.ts';

const hash = (token: string) => createHash('sha256').update(token).digest();

export async function startSession(
  client: PoolClient,
  tenant: string,
  user: string,
  now: Date,
  limits: SessionLimits,
): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await client.query('DELETE FROM sessions WHERE tenant_id = $1 AND expires_at <= $2', [tenant, now]);
  await client.query(
    `INSERT INTO sessions (tenant_id, token_sha256, user_id, created_at, seen_at, expires_at)
     VALUES ($1, $2, $3, $4, $4, $5)`,
    [tenant, hash(token), user, now, new Date(now.getTime() + limits.hours * 3_600_000)],
  );
  await record(client, { tenant, at: now, by: { user }, action: 'signed_in' });
  return token;
}
