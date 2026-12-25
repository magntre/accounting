import { createHash, randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Database } from '../../database/src/database.ts';
import { record } from './events.ts';
import type { SessionLimits } from './settings.ts';

export type Session = { tenant: string; user: string; name: string; role: string; token: Buffer };

const hash = (token: string) => createHash('sha256').update(token).digest();
export const sessionKey = (token: string) => hash(token).toString('hex');
const idleSince = (now: Date, { idleMinutes }: SessionLimits) => new Date(now.getTime() - idleMinutes * 60_000);

export async function startSession(
  client: PoolClient,
  tenant: string,
  user: string,
  now: Date,
  limits: SessionLimits,
): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await client.query('DELETE FROM sessions WHERE tenant_id = $1 AND (expires_at <= $2 OR seen_at <= $3)', [
    tenant,
    now,
    idleSince(now, limits),
  ]);
  await client.query(
    `INSERT INTO sessions (tenant_id, token_sha256, user_id, created_at, seen_at, expires_at)
     VALUES ($1, $2, $3, $4, $4, $5)`,
    [tenant, hash(token), user, now, new Date(now.getTime() + limits.hours * 3_600_000)],
  );
  await record(client, { tenant, at: now, by: { user }, action: 'signed_in' });
  return token;
}

export async function findSession(
  database: Database,
  token: string | undefined,
  now: Date,
  limits: SessionLimits,
): Promise<Session | undefined> {
  if (!token) return undefined;
  const key = hash(token);
  const found = await database.withLookup(key.toString('hex'), async (client) => {
    const { rows } = await client.query<{ tenant_id: string }>('SELECT tenant_id FROM sessions WHERE token_sha256 = $1', [
      key,
    ]);
    return rows[0];
  });
  if (!found) return undefined;
  const tenant = found.tenant_id;
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ user: string; name: string; role: string; live: boolean; stale: boolean }>(
      `SELECT u.id AS user, u.name, u.role, s.seen_at <= $3 AS stale,
         s.expires_at > $4 AND s.seen_at > $5 AND u.disabled_at IS NULL AS live
       FROM sessions s JOIN users u ON u.tenant_id = s.tenant_id AND u.id = s.user_id
       WHERE s.tenant_id = $1 AND s.token_sha256 = $2`,
      [tenant, key, new Date(now.getTime() - 60_000), now, idleSince(now, limits)],
    );
    if (!rows.length) return undefined;
    const { user, name, role, live, stale } = rows[0]!;
    if (!live) {
      await client.query('DELETE FROM sessions WHERE tenant_id = $1 AND token_sha256 = $2', [tenant, key]);
      return undefined;
    }
    if (stale) {
      await client.query('UPDATE sessions SET seen_at = $3 WHERE tenant_id = $1 AND token_sha256 = $2', [tenant, key, now]);
    }
    return { tenant, user, name, role, token: key };
  });
}

export function endSession(database: Database, { tenant, user, token }: Session, now: Date): Promise<void> {
  return database.withTenant(tenant, async (client) => {
    const { rowCount } = await client.query('DELETE FROM sessions WHERE tenant_id = $1 AND token_sha256 = $2', [
      tenant,
      token,
    ]);
    if (rowCount) await record(client, { tenant, at: now, by: { user }, action: 'signed_out' });
  });
}
