import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Annotation } from '../bank/annotation.ts';
import type { Part } from '../bank/parts.ts';
import { shownPlan } from '../bank/submit-coding.ts';
import { lockPostings } from '../books/opening-balances.ts';
import type { Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { record } from '../users/events.ts';
import { assistantId } from './connections.ts';

export const proposalDays = 7;
export const mostProposals = 100;

export type Preparing = {
  tenant: string;
  user: string;
  assistant: { client: string; connection: string };
  line: string;
  parts: Part[];
  about: Annotation;
  maxAgeDays: number;
  now: Date;
};

export async function prepareProposal(database: Database, { tenant, user, assistant, line, parts, about, maxAgeDays, now }: Preparing) {
  const planned = await shownPlan(database, { tenant, line, parts, maxAgeDays, about });
  if ('refused' in planned) return planned;
  const { plan, ...shown } = planned;
  const ends = new Date(now.getTime() + proposalDays * 86_400_000);
  const kept = await database.withTenant(tenant, async (client): Promise<Refused | Date> => {
    await lockPostings(client, tenant);
    const connected = await client.query(
      `SELECT FROM assistant_tokens WHERE tenant_id = $1 AND user_id = $2 AND kind = 'Grant'
       AND grant_sha256 = decode($3, 'hex') AND expires_at > $4 FOR SHARE`,
      [tenant, user, assistant.connection, now],
    );
    if (!connected.rows.length) return refused({ code: 'connection_ended', message: 'the connection has ended' });
    await client.query('DELETE FROM assistant_proposals WHERE tenant_id = $1 AND expires_at <= $2 AND posting_id IS NULL', [tenant, now]);
    const known = await assistantId(client, tenant, assistant.client);
    const same = await client.query<{ expires: Date }>(
      `SELECT expires_at AS expires FROM assistant_proposals
       WHERE tenant_id = $1 AND line_id = $2 AND user_id = $3 AND assistant_id = $4 AND connection = $5 AND plan = $6 AND posting_id IS NULL`,
      [tenant, line, user, known, assistant.connection, plan],
    );
    if (same.rows[0]) return same.rows[0].expires;
    const open = await client.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM assistant_proposals WHERE tenant_id = $1 AND user_id = $2 AND line_id <> $3 AND posting_id IS NULL',
      [tenant, user, line],
    );
    if (open.rows[0]!.count >= mostProposals) {
      return refused({ code: 'too_many_proposals', message: `${mostProposals} proposals are waiting: a person has to decide them first` });
    }
    await client.query('DELETE FROM assistant_proposals WHERE tenant_id = $1 AND line_id = $2 AND posting_id IS NULL', [tenant, line]);
    await client.query(
      `INSERT INTO assistant_proposals
         (tenant_id, id, line_id, user_id, assistant_id, connection, parts, contact, note, plan, prepared_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        ...[tenant, randomUUID(), line, user, known, assistant.connection],
        ...[JSON.stringify(parts), about.contact && JSON.stringify(about.contact), about.note, plan, now, ends],
      ],
    );
    await record(client, { tenant, at: now, by: { user }, action: 'proposal_prepared', subject: line, assistant: known });
    return ends;
  });
  return 'refused' in kept ? kept : { expires: kept.toISOString(), ...shown };
}

export async function dropProposals(client: PoolClient, tenant: string, which: { connection: string } | { user: string }): Promise<void> {
  const [column, value] = 'user' in which ? ['user_id', which.user] : ['connection', which.connection];
  await client.query(`DELETE FROM assistant_proposals WHERE tenant_id = $1 AND ${column} = $2 AND posting_id IS NULL`, [tenant, value]);
}
