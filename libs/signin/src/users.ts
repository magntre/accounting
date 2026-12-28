import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Database } from '../../database/src/database.ts';
import { hashCode, newCode } from './code.ts';
import { record, type SignInAction } from './events.ts';
import { refused, type Refused } from './refused.ts';

export type Operator = { database: Database; tenant: string; by: string; now: Date };
export type Issued = { user: string; code: string; expires: Date };
export type Listed = { id: string; name: string; state: 'linked' | 'unlinked' | 'disabled'; provider: string; email: string | null; role: string };

export type Ready = (client: PoolClient, tenant: string) => Promise<Refused | undefined>;
export type Forget = (client: PoolClient, operator: Operator, user: string) => Promise<void>;

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const providerOf = `coalesce(
  (SELECT c.provider FROM link_codes c WHERE c.tenant_id = u.tenant_id AND c.user_id = u.id),
  (SELECT max(p.provider) FROM identities p WHERE p.tenant_id = u.tenant_id AND p.user_id = u.id))`;

async function note(client: PoolClient, { tenant, by, now }: Operator, action: SignInAction, subject: string): Promise<void> {
  await record(client, { tenant, at: now, by: { operator: by }, action, subject });
}

async function putCode(client: PoolClient, operator: Operator, user: string, provider: string, minutes: number): Promise<Issued> {
  const code = newCode();
  const expires = new Date(operator.now.getTime() + minutes * 60_000);
  await client.query(
    `INSERT INTO link_codes (tenant_id, user_id, provider, code_sha256, expires_at) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (tenant_id, user_id) DO UPDATE
     SET provider = excluded.provider, code_sha256 = excluded.code_sha256, expires_at = excluded.expires_at, used_at = NULL`,
    [operator.tenant, user, provider, hashCode(code), expires],
  );
  await note(client, operator, 'code_issued', user);
  return { user, code, expires };
}

export async function addUser(
  operator: Operator,
  { name, provider, minutes, role }: { name: string; provider: string; minutes: number; role: string },
  ready?: Ready,
): Promise<Issued | Refused> {
  const { database, tenant } = operator;
  if (!/^\P{Cc}{1,100}$/u.test(name)) {
    return refused('bad_name', 'a name is 1 to 100 characters on one line');
  }
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(provider)) {
    return refused('bad_provider', 'a provider is named in lower case, such as google');
  }
  return database.withTenant(tenant, async (client) => {
    const unready = await ready?.(client, tenant);
    if (unready) return unready;
    const id = randomUUID();
    await client.query('INSERT INTO users (tenant_id, id, name, role) VALUES ($1, $2, $3, $4)', [tenant, id, name, role]);
    await note(client, operator, 'user_added', id);
    return putCode(client, operator, id, provider, minutes);
  });
}

type Found = { disabled: boolean; linked: boolean; provider: string | null };

async function onUser<T>(
  { database, tenant }: Operator,
  user: string,
  work: (client: PoolClient, found: Found) => Promise<T>,
): Promise<T | Refused> {
  const unknown = refused('unknown_user', 'there is no such user');
  if (!uuid.test(user)) return unknown;
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ disabled: boolean }>(
      'SELECT disabled_at IS NOT NULL AS disabled FROM users WHERE tenant_id = $1 AND id = $2 FOR UPDATE',
      [tenant, user],
    );
    if (!rows.length) return unknown;
    const link = await client.query<{ linked: boolean; provider: string | null }>(
      `SELECT ${providerOf} AS provider, EXISTS (SELECT FROM identities i
         WHERE i.tenant_id = u.tenant_id AND i.user_id = u.id AND i.unlinked_at IS NULL) AS linked
       FROM users u WHERE u.tenant_id = $1 AND u.id = $2`,
      [tenant, user],
    );
    return work(client, { ...rows[0]!, ...link.rows[0]! });
  });
}

export function issueCode(operator: Operator, user: string, minutes: number): Promise<Issued | Refused> {
  return onUser(operator, user, async (client, { disabled, linked, provider }) => {
    if (disabled) return refused('user_disabled', 'the user is disabled');
    if (linked) return refused('already_linked', 'the user is linked already: unlink first');
    if (!provider) {
      return refused('provider_unknown', 'restored before this user first signed in, so no provider is known: disable them and add them again');
    }
    return putCode(client, operator, user, provider, minutes);
  });
}

async function shutOut(client: PoolClient, { tenant, now }: Operator, user: string): Promise<void> {
  await client.query('UPDATE link_codes SET used_at = $3 WHERE tenant_id = $1 AND user_id = $2 AND used_at IS NULL', [
    tenant,
    user,
    now,
  ]);
  await client.query('DELETE FROM sessions WHERE tenant_id = $1 AND user_id = $2', [tenant, user]);
}

export function unlinkUser(operator: Operator, user: string, forget?: Forget): Promise<void | Refused> {
  return onUser(operator, user, async (client, { linked }) => {
    if (!linked) return refused('not_linked', 'the user is not linked');
    await client.query(
      'UPDATE identities SET unlinked_at = $3 WHERE tenant_id = $1 AND user_id = $2 AND unlinked_at IS NULL',
      [operator.tenant, user, operator.now],
    );
    await shutOut(client, operator, user);
    await forget?.(client, operator, user);
    await note(client, operator, 'unlinked', user);
  });
}

export function disableUser(operator: Operator, user: string, forget?: Forget): Promise<void | Refused> {
  return onUser(operator, user, async (client, { disabled }) => {
    if (disabled) return refused('user_disabled', 'the user is disabled');
    await client.query('UPDATE users SET disabled_at = $3 WHERE tenant_id = $1 AND id = $2', [
      operator.tenant,
      user,
      operator.now,
    ]);
    await shutOut(client, operator, user);
    await forget?.(client, operator, user);
    await note(client, operator, 'disabled', user);
  });
}

export async function otherLinked(client: PoolClient, tenant: string, user: string): Promise<boolean> {
  const { rows } = await client.query(
    `SELECT 1 FROM users u
       JOIN identities i ON i.tenant_id = u.tenant_id AND i.user_id = u.id AND i.unlinked_at IS NULL
       WHERE u.tenant_id = $1 AND u.id <> $2 AND u.disabled_at IS NULL LIMIT 1`,
    [tenant, user],
  );
  return rows.length > 0;
}

export function hasOtherLinkedUser(database: Database, { tenant, user }: { tenant: string; user: string }): Promise<boolean> {
  return database.withTenant(tenant, (client) => otherLinked(client, tenant, user));
}

export function listUsers(database: Database, tenant: string): Promise<Listed[]> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<Listed>(
      `SELECT u.id, u.name, u.role, coalesce(${providerOf}, '-') AS provider, i.email,
         CASE WHEN u.disabled_at IS NOT NULL THEN 'disabled' WHEN i.id IS NULL THEN 'unlinked' ELSE 'linked' END AS state
       FROM users u
       LEFT JOIN identities i ON i.tenant_id = u.tenant_id AND i.user_id = u.id AND i.unlinked_at IS NULL
       WHERE u.tenant_id = $1 ORDER BY u.created_at, u.id`,
      [tenant],
    );
    return rows;
  });
}
