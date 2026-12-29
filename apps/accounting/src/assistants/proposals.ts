import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Annotation } from '../bank/annotation.ts';
import { storedLine } from '../bank/coding.ts';
import { shownConversion } from '../bank/conversion-screen.ts';
import { proposedConversion } from '../bank/conversion.ts';
import type { Part } from '../bank/parts.ts';
import { shownPlan } from '../bank/submit-coding.ts';
import { lockPostings } from '../books/opening-balances.ts';
import type { Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { record } from '../users/events.ts';
import { assistantId } from './connections.ts';

export const proposalDays = 7;
export const mostProposals = 100;

type Asking = {
  tenant: string;
  user: string;
  assistant: { client: string; connection: string };
  maxAgeDays: number;
  now: Date;
};

export type Preparing = Asking & { line: string; parts: Part[]; about: Annotation };
export type PreparingConversion = Asking & { line: string; other: string };

type Kept = { line: string; other: string | null; parts: Part[]; about: Annotation; plan: string };

export async function prepareProposal(database: Database, { line, parts, about, ...asking }: Preparing) {
  const { tenant, maxAgeDays } = asking;
  const planned = await shownPlan(database, { tenant, line, parts, maxAgeDays, about });
  if ('refused' in planned) return planned;
  const { plan, ...shown } = planned;
  const kept = await keep(database, asking, { line, other: null, parts, about, plan });
  return 'refused' in kept ? kept : { expires: kept.toISOString(), ...shown };
}

export async function prepareConversion(database: Database, { line, other, ...asking }: PreparingConversion) {
  const { tenant, maxAgeDays } = asking;
  const planned = await shownConversion(database, { tenant, line, other, maxAgeDays, digest: proposedConversion });
  if ('refused' in planned) return planned;
  const { plan, ...shown } = planned;
  const found = await database.withTenant(tenant, (client) => storedLine(client, tenant, line));
  if (!found) return refused({ code: 'no_line', message: 'there is no such line, or its upload is removed' });
  const [out, into] = BigInt(found.amount) < 0n ? [line, other] : [other, line];
  const kept = await keep(database, asking, { line: out, other: into, parts: [], about: {}, plan });
  return 'refused' in kept ? kept : { expires: kept.toISOString(), ...shown };
}

async function keep(database: Database, { tenant, user, assistant, now }: Asking, { line, other, parts, about, plan }: Kept) {
  const ends = new Date(now.getTime() + proposalDays * 86_400_000);
  const lines = other === null ? [line] : [line, other];
  return database.withTenant(tenant, async (client): Promise<Refused | Date> => {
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
    const replaced = '(line_id = ANY($LINES::uuid[]) OR other_line_id = ANY($LINES::uuid[]))';
    const open = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM assistant_proposals
       WHERE tenant_id = $1 AND user_id = $2 AND posting_id IS NULL AND ${replaced.replaceAll('$LINES', '$3')} IS NOT TRUE`,
      [tenant, user, lines],
    );
    if (open.rows[0]!.count >= mostProposals) {
      return refused({ code: 'too_many_proposals', message: `${mostProposals} proposals are waiting: a person has to decide them first` });
    }
    await client.query(
      `DELETE FROM assistant_proposals WHERE tenant_id = $1 AND posting_id IS NULL AND ${replaced.replaceAll('$LINES', '$2')}`,
      [tenant, lines],
    );
    await client.query(
      `INSERT INTO assistant_proposals
         (tenant_id, id, line_id, other_line_id, user_id, assistant_id, connection, parts, contact, note, plan, prepared_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        ...[tenant, randomUUID(), line, other, user, known, assistant.connection],
        ...[JSON.stringify(parts), about.contact && JSON.stringify(about.contact), about.note, plan, now, ends],
      ],
    );
    await record(client, { tenant, at: now, by: { user }, action: 'proposal_prepared', subject: line, assistant: known });
    return ends;
  });
}

export async function dropProposals(client: PoolClient, tenant: string, which: { connection: string } | { user: string }): Promise<void> {
  const [column, value] = 'user' in which ? ['user_id', which.user] : ['connection', which.connection];
  await client.query(`DELETE FROM assistant_proposals WHERE tenant_id = $1 AND ${column} = $2 AND posting_id IS NULL`, [tenant, value]);
}
