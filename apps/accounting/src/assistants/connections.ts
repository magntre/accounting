import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Levels } from '../../../../libs/api/src/assistant-ticks.ts';
import { grantSeconds, pendingSeconds } from '../../../../libs/assistant-access/src/access.ts';
import { record, type Actor } from '../users/events.ts';
import { dropProposals } from './proposals.ts';

export type Connection = { id: string; client: string; user: string; scopes: string[]; levels: Levels; allowed: Date; ends: Date };
export type Which = { user?: string; id?: string };
export type Withdrawal = { tenant: string; by: Actor; now: Date; why: 'by_user' | 'by_operator' | 'user_disabled' | 'user_unlinked' };

type Row = Omit<Connection, 'scopes' | 'levels' | 'allowed'> & { resources: Record<string, string> | null; levels: Levels | null; issued: number };

export const isConnectionId = (id: string) => /^[0-9a-f]{64}$/.test(id);

export async function held(client: PoolClient, tenant: string, now: Date, { user, id }: Which = {}): Promise<Connection[]> {
  const unused = new Date(now.getTime() + (grantSeconds - pendingSeconds) * 1000);
  const { rows } = await client.query<Row>(
    `SELECT encode(g.grant_sha256, 'hex') AS id, g.data->>'clientId' AS client, u.name AS user,
       g.data->'resources' AS resources, g.data->'levels' AS levels, (g.data->>'iat')::float8 AS issued, g.expires_at AS ends
     FROM assistant_tokens g JOIN users u ON u.tenant_id = g.tenant_id AND u.id = g.user_id
     WHERE g.tenant_id = $1 AND g.kind = 'Grant' AND g.expires_at > $2
       AND ($4::uuid IS NULL OR g.user_id = $4) AND ($5::text IS NULL OR encode(g.grant_sha256, 'hex') = $5)
       AND (g.expires_at > $3 OR EXISTS (SELECT 1 FROM assistant_tokens t WHERE t.tenant_id = g.tenant_id
         AND t.grant_sha256 = g.grant_sha256 AND t.kind <> 'Grant' AND t.expires_at > $2))
     ORDER BY issued, id`,
    [tenant, now, unused, user ?? null, id ?? null],
  );
  return rows.map(({ resources, levels, issued, ...row }) => ({
    ...row,
    levels: levels ?? {},
    scopes: Object.values(resources ?? {}).join(' ').split(' ').filter(Boolean),
    allowed: new Date(issued * 1000),
  }));
}

export async function keepLevels(client: PoolClient, tenant: string, connection: string, levels: Levels): Promise<void> {
  await client.query(
    `UPDATE assistant_tokens SET data = data || jsonb_build_object('levels', $3::jsonb)
     WHERE tenant_id = $1 AND grant_sha256 = decode($2, 'hex') AND kind = 'Grant'`,
    [tenant, connection, JSON.stringify(levels)],
  );
}

export async function assistantId(client: PoolClient, tenant: string, assistant: string): Promise<string> {
  await client.query(
    'INSERT INTO assistant_clients (tenant_id, id, client) VALUES ($1, $2, $3) ON CONFLICT (tenant_id, client) DO NOTHING',
    [tenant, randomUUID(), assistant],
  );
  const { rows } = await client.query<{ id: string }>('SELECT id FROM assistant_clients WHERE tenant_id = $1 AND client = $2', [
    tenant,
    assistant,
  ]);
  return rows[0]!.id;
}

export async function withdraw(client: PoolClient, { tenant, by, now, why }: Withdrawal, which: Which): Promise<number> {
  let withdrawn = 0;
  for (const connection of await held(client, tenant, now, which)) {
    const { rows } = await client.query<{ user: string }>(
      `DELETE FROM assistant_tokens WHERE tenant_id = $1 AND grant_sha256 = decode($2, 'hex') RETURNING user_id AS "user"`,
      [tenant, connection.id],
    );
    if (!rows[0]) continue;
    await dropProposals(client, tenant, { connection: connection.id });
    const subject = await assistantId(client, tenant, connection.client);
    await record(client, { tenant, at: now, by, action: 'assistant_withdrawn', subject, of: rows[0].user, reason: why });
    withdrawn++;
  }
  return withdrawn;
}

export async function endAll(client: PoolClient, withdrawal: Withdrawal, user: string): Promise<void> {
  await withdraw(client, withdrawal, { user });
  await dropProposals(client, withdrawal.tenant, { user });
  await client.query('DELETE FROM assistant_tokens WHERE tenant_id = $1 AND user_id = $2', [withdrawal.tenant, user]);
}
