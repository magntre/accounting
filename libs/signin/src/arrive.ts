import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Database } from '../../database/src/database.ts';
import { record } from './events.ts';
import type { Identity } from './provider.ts';
import { sessionKey, startSession } from './sessions.ts';
import type { SessionLimits } from './settings.ts';

type Refusal = 'not_linked' | 'link_refused' | 'user_disabled';
export type Arrival = { token: string } | { refused: Refusal };
export type Visit = { identity: Identity; provider: string; now: Date; limits: SessionLimits };

export type Linked = (client: PoolClient, tenant: string, token: Buffer, now: Date) => Promise<void>;

type Owner = { tenant_id: string; user_id: string };

const linkRefused: Arrival = { refused: 'link_refused' };

async function refuse(client: PoolClient, { tenant_id, user_id }: Owner, now: Date, reason: Refusal): Promise<Arrival> {
  await record(client, { tenant: tenant_id, at: now, by: { user: user_id }, action: 'refused', reason });
  return { refused: reason };
}

async function active(client: PoolClient, { tenant_id, user_id }: Owner): Promise<boolean> {
  const { rows } = await client.query(
    'SELECT 1 FROM users WHERE tenant_id = $1 AND id = $2 AND disabled_at IS NULL FOR UPDATE',
    [tenant_id, user_id],
  );
  return rows.length > 0;
}

export async function signIn(database: Database, { identity, now, limits }: Visit): Promise<Arrival> {
  const { issuer, subject } = identity;
  const linked = 'FROM identities WHERE issuer = $1 AND subject = $2 AND unlinked_at IS NULL';
  const owner = await database.withLookup(`${issuer} ${subject}`, async (client) => {
    const { rows } = await client.query<Owner>(`SELECT tenant_id, user_id ${linked}`, [issuer, subject]);
    return rows[0];
  });
  if (!owner) return { refused: 'not_linked' };
  const { tenant_id: tenant, user_id: user } = owner;
  return database.withTenant(tenant, async (client): Promise<Arrival> => {
    if (!(await active(client, owner))) return refuse(client, owner, now, 'user_disabled');
    const still = await client.query(`SELECT 1 ${linked} AND tenant_id = $3 AND user_id = $4`, [
      issuer,
      subject,
      tenant,
      user,
    ]);
    if (!still.rows.length) return refuse(client, owner, now, 'not_linked');
    return { token: await startSession(client, tenant, user, now, limits) };
  });
}

export async function linkAndSignIn(database: Database, code: Buffer, visit: Visit, then?: Linked): Promise<Arrival> {
  const { identity, provider, now, limits } = visit;
  const owner = await database.withLookup(code.toString('hex'), async (client) => {
    const { rows } = await client.query<Owner>(
      'SELECT tenant_id, user_id FROM link_codes WHERE code_sha256 = $1 AND used_at IS NULL',
      [code],
    );
    return rows[0];
  });
  if (!owner) return linkRefused;
  const { tenant_id: tenant, user_id: user } = owner;
  try {
    return await database.withTenant(tenant, async (client): Promise<Arrival> => {
      if (!(await active(client, owner))) return refuse(client, owner, now, 'link_refused');
      const used = await client.query(
        `UPDATE link_codes SET used_at = $4
         WHERE tenant_id = $1 AND user_id = $2 AND code_sha256 = $3 AND provider = $5
           AND used_at IS NULL AND expires_at > $4`,
        [tenant, user, code, now, provider],
      );
      if (!used.rowCount) return refuse(client, owner, now, 'link_refused');
      const linked = randomUUID();
      await client.query(
        `INSERT INTO identities (tenant_id, id, user_id, provider, issuer, subject, email, linked_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [tenant, linked, user, provider, identity.issuer, identity.subject, identity.email, now],
      );
      await record(client, { tenant, at: now, by: { user }, action: 'linked', subject: linked });
      const token = await startSession(client, tenant, user, now, limits);
      await then?.(client, tenant, Buffer.from(sessionKey(token), 'hex'), now);
      return { token };
    });
  } catch (error) {
    if ((error as { code?: string }).code !== '23505') throw error;
    return database.withTenant(tenant, (client) => refuse(client, owner, now, 'link_refused'));
  }
}
