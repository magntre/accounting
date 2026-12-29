import type { Levels } from '../../../../libs/api/src/assistant-ticks.ts';
import type { Kind, Store } from '../../../../libs/assistant-access/src/store.ts';
import { busy, type Gate } from '../../../../libs/signin/src/web/limits.ts';
import { isTenant, type Database } from '../database/database.ts';
import { record } from '../users/events.ts';
import { assistantId } from './connections.ts';
import { dropProposals } from './proposals.ts';

export class LookupsBusy extends Error {}

export function assistantStore(database: Database, now: () => Date, lookups: Gate): Store {
  const sought = (digest: Buffer, kind: Kind) =>
    database.withLookup(digest.toString('hex'), async (client) => {
      const { rows } = await client.query<{ tenant: string; data: Record<string, unknown>; used: boolean }>(
        `SELECT tenant_id AS tenant, data, used_at IS NOT NULL AS used FROM assistant_tokens
         WHERE token_sha256 = $1 AND kind = $2 AND expires_at > $3`,
        [digest, kind, now()],
      );
      return rows[0];
    });

  const found = async (digest: Buffer, kind: Kind) => {
    const row = await lookups(() => sought(digest, kind));
    if (row === busy) throw new LookupsBusy('too many lookups at once');
    return row;
  };

  const change = async (kind: Kind, digest: Buffer, text: string, values: unknown[] = []) => {
    const row = await found(digest, kind);
    if (!row) return false;
    return database.withTenant(row.tenant, async (client) => {
      const { rowCount } = await client.query(text, [row.tenant, digest, ...values]);
      return rowCount! > 0;
    });
  };

  return {
    async keep(kind, digest, { account, grant, data, expiresIn }) {
      const [tenant, user] = account.split('.');
      if (!tenant || !isTenant(tenant) || !user) throw new Error('not an account of a tenant');
      const at = now();
      await database.withTenant(tenant, async (client) => {
        await client.query('DELETE FROM assistant_tokens WHERE tenant_id = $1 AND expires_at <= $2', [tenant, at]);
        await client.query(
          `INSERT INTO assistant_tokens (tenant_id, token_sha256, kind, grant_sha256, user_id, data, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (tenant_id, token_sha256) DO UPDATE
           SET data = excluded.data || jsonb_strip_nulls(jsonb_build_object('levels', assistant_tokens.data->'levels')),
             expires_at = excluded.expires_at`,
          [tenant, digest, kind, grant, user, data, new Date(at.getTime() + expiresIn * 1000)],
        );
      });
    },
    find: (kind, digest) => found(digest, kind),
    use: (kind, digest) =>
      change(
        kind,
        digest,
        'UPDATE assistant_tokens SET used_at = $3 WHERE tenant_id = $1 AND token_sha256 = $2 AND used_at IS NULL',
        [now()],
      ),
    async remove(kind, digest) {
      await change(kind, digest, 'DELETE FROM assistant_tokens WHERE tenant_id = $1 AND token_sha256 = $2');
    },
    async end(grant, why) {
      const row = await found(grant, 'Grant');
      if (!row) return;
      const { tenant } = row;
      const unrecorded = await database.withTenant(tenant, async (client) => {
        const { rows } = await client.query<{ kind: Kind; user: string; assistant: string }>(
          `DELETE FROM assistant_tokens WHERE tenant_id = $1 AND grant_sha256 = $2
           RETURNING kind, user_id AS "user", data->>'clientId' AS assistant`,
          [tenant, grant],
        );
        await dropProposals(client, tenant, { connection: grant.toString('hex') });
        const ended = rows.find(({ kind }) => kind === 'Grant');
        if (!ended || !why) return;
        const { user, assistant } = ended;
        await client.query('SAVEPOINT ended');
        try {
          const subject = await assistantId(client, tenant, assistant);
          const event = { tenant, at: now(), by: { operator: 'assistant' }, subject, of: user };
          await record(
            client,
            why === 'reused'
              ? { ...event, action: 'assistant_reuse_seen' }
              : { ...event, action: 'assistant_withdrawn', reason: 'by_assistant' },
          );
        } catch (error) {
          await client.query('ROLLBACK TO SAVEPOINT ended');
          return { error };
        }
      });
      if (unrecorded) throw unrecorded.error;
    },
  };
}

export async function roleOf(database: Database, account: string): Promise<string | undefined> {
  const [tenant, user] = account.split('.');
  if (!tenant || !isTenant(tenant) || !user) return undefined;
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ role: string }>(
      'SELECT role FROM users WHERE tenant_id = $1 AND id::text = $2 AND disabled_at IS NULL',
      [tenant, user],
    );
    return rows[0]?.role;
  });
}

export async function levelsOf(database: Database, tenant: string, connection: string): Promise<Levels> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ levels: Levels | null }>(
      `SELECT data->'levels' AS levels FROM assistant_tokens WHERE tenant_id = $1 AND grant_sha256 = decode($2, 'hex') AND kind = 'Grant'`,
      [tenant, connection],
    );
    return rows[0]?.levels ?? {};
  });
}

export async function mayAssist(database: Database, account: string): Promise<boolean> {
  return (await roleOf(database, account)) !== undefined;
}
