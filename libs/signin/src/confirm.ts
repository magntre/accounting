import { timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Database } from '../../database/src/database.ts';
import { hashCode, newCode } from './code.ts';
import { record } from './events.ts';
import type { Identity } from './provider.ts';
import { refused, type Refused } from './refused.ts';
import type { Session } from './sessions.ts';
import { otherLinked, type Issued, type Operator } from './users.ts';

export type How = 'second_user' | 'provider' | 'operator_code';
export type Confirmation = { tenant: string; change: string; by: string; how: How; at: Date };
export type Apply = (client: PoolClient, confirmation: Confirmation) => Promise<boolean>;
export type Unconfirmed = 'own_change' | 'second_user_first' | 'code_refused' | 'not_fresh' | 'other_account' | 'not_pending';
export type Outcome = { confirmed: Confirmation } | { unconfirmed: Unconfirmed };
export type Asked = { change: string; tenant: string; user: string; session: string; asked: number };

const clockLeewaySeconds = 60;
const codeMinutes = 10;
const codeTries = 5;

async function applied(client: PoolClient, confirmation: Confirmation, apply: Apply): Promise<Outcome> {
  await client.query('SAVEPOINT apply');
  if (!(await apply(client, confirmation))) {
    await client.query('ROLLBACK TO SAVEPOINT apply');
    return turnedDown(client, confirmation, 'not_pending');
  }
  const { tenant, change, by, how, at } = confirmation;
  await record(client, { tenant, at, by: { user: by }, action: 'change_confirmed', subject: change, reason: how });
  return { confirmed: confirmation };
}

async function turnedDown(client: PoolClient, confirmation: Confirmation, unconfirmed: Unconfirmed): Promise<Outcome> {
  const { tenant, change, by, at } = confirmation;
  await record(client, { tenant, at, by: { user: by }, action: 'refused', subject: change, reason: unconfirmed });
  return { unconfirmed };
}

export function confirmBySecondUser(
  database: Database,
  { tenant, user }: Session,
  { change, requester }: { change: string; requester: string },
  at: Date,
  apply: Apply,
): Promise<Outcome> {
  return database.withTenant(tenant, (client) => {
    const confirmation: Confirmation = { tenant, change, by: user, how: 'second_user', at };
    return user === requester ? turnedDown(client, confirmation, 'own_change') : applied(client, confirmation, apply);
  });
}

export function confirmByCode(
  database: Database,
  { tenant, user }: Session,
  { change, code }: { change: string; code: string },
  at: Date,
  apply: Apply,
): Promise<Outcome> {
  return database.withTenant(tenant, async (client) => {
    const confirmation: Confirmation = { tenant, change, by: user, how: 'operator_code', at };
    if (await otherLinked(client, tenant, user)) return turnedDown(client, confirmation, 'second_user_first');
    const { rows } = await client.query<{ code_sha256: Buffer }>(
      `UPDATE confirmation_codes SET tries = tries + 1
       WHERE tenant_id = $1 AND change_id = $2 AND user_id = $3 AND used_at IS NULL AND expires_at > $4 AND tries < $5
       RETURNING code_sha256`,
      [tenant, change, user, at, codeTries],
    );
    if (!rows.length || !timingSafeEqual(rows[0]!.code_sha256, hashCode(code))) {
      return turnedDown(client, confirmation, 'code_refused');
    }
    await client.query('UPDATE confirmation_codes SET used_at = $3 WHERE tenant_id = $1 AND change_id = $2', [tenant, change, at]);
    return applied(client, confirmation, apply);
  });
}

export function issueChangeCode(
  { database, tenant, by, now }: Operator,
  { user, change }: { user: string; change: string },
): Promise<Issued | Refused> {
  return database.withTenant(tenant, async (client) => {
    const active = await client.query('SELECT 1 FROM users WHERE tenant_id = $1 AND id = $2 AND disabled_at IS NULL', [
      tenant,
      user,
    ]);
    if (!active.rows.length) return refused('user_not_found', 'there is no such active user');
    if (await otherLinked(client, tenant, user)) return refused('second_user_first', 'another linked user confirms this');
    const code = newCode();
    const expires = new Date(now.getTime() + codeMinutes * 60_000);
    await client.query(
      `INSERT INTO confirmation_codes (tenant_id, change_id, user_id, code_sha256, expires_at) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (tenant_id, change_id) DO UPDATE
       SET user_id = excluded.user_id, code_sha256 = excluded.code_sha256, expires_at = excluded.expires_at,
         tries = 0, used_at = NULL`,
      [tenant, change, user, hashCode(code), expires],
    );
    await record(client, { tenant, at: now, by: { operator: by }, action: 'code_issued', subject: change });
    return { user, code, expires };
  });
}

export function confirmByProvider(
  database: Database,
  { change, tenant, user, session, asked }: Asked,
  { issuer, subject, authenticatedAt }: Identity,
  at: Date,
  apply: Apply,
): Promise<Outcome> {
  return database.withTenant(tenant, async (client) => {
    const confirmation: Confirmation = { tenant, change, by: user, how: 'provider', at };
    const same = await client.query(
      `SELECT 1 FROM sessions s
       JOIN identities i ON i.tenant_id = s.tenant_id AND i.user_id = s.user_id AND i.unlinked_at IS NULL
       WHERE s.tenant_id = $1 AND s.token_sha256 = $2 AND s.user_id = $3 AND s.expires_at > $4
         AND i.issuer = $5 AND i.subject = $6`,
      [tenant, Buffer.from(session, 'hex'), user, at, issuer, subject],
    );
    if (!same.rows.length) return turnedDown(client, confirmation, 'other_account');
    if (authenticatedAt === undefined || authenticatedAt < Math.floor(asked / 1000) - clockLeewaySeconds) {
      return turnedDown(client, confirmation, 'not_fresh');
    }
    if (await otherLinked(client, tenant, user)) return turnedDown(client, confirmation, 'second_user_first');
    return applied(client, confirmation, apply);
  });
}
