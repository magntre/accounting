import type { PoolClient } from 'pg';
import type { CodingSaved } from '../../../../libs/api/src/routes.ts';
import type { Annotation } from '../bank/annotation.ts';
import { proposedDigest, saveCoding } from '../bank/coding.ts';
import { proposedConversion, saveConversion } from '../bank/conversion.ts';
import type { Part } from '../bank/parts.ts';
import type { Late } from '../books/first-open-day.ts';
import { lockPostings } from '../books/opening-balances.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { record } from '../users/events.ts';
import { held } from './connections.ts';

type Asked = { tenant: string; user: string; proposal: string; now: Date };
export type Confirming = Asked & { seen: string; maxAgeDays: number; permits: (assistant: string) => boolean; late?: Late };

type Open = {
  line: string;
  other: string | null;
  assistant: string;
  connection: string;
  parts: Part[];
  contact: Annotation['contact'] | null;
  note: string | null;
  plan: string;
};

const gone = refused({ code: 'proposal_changed', message: 'the proposal is no longer waiting' });
const ended = refused({ code: 'connection_ended', message: 'the connection has ended' });

async function open(client: PoolClient, { tenant, user, proposal, now }: Asked, lock = ''): Promise<Open | undefined> {
  if (!isUuid(proposal)) return undefined;
  const { rows } = await client.query<Open>(
    `SELECT line_id AS line, other_line_id AS other, assistant_id AS assistant, connection, parts, contact, note, plan FROM assistant_proposals
     WHERE tenant_id = $1 AND id = $2 AND user_id = $3 AND expires_at > $4 AND posting_id IS NULL ${lock}`,
    [tenant, proposal, user, now],
  );
  return rows[0];
}

async function mayBook(client: PoolClient, asked: Confirming, found: Open): Promise<Refused | undefined> {
  const { tenant, user, now, permits } = asked;
  const enabled = await client.query('SELECT FROM users WHERE tenant_id = $1 AND id = $2 AND disabled_at IS NULL FOR SHARE', [
    tenant,
    user,
  ]);
  await client.query(
    `SELECT FROM assistant_tokens WHERE tenant_id = $1 AND kind = 'Grant' AND grant_sha256 = decode($2, 'hex') FOR SHARE`,
    [tenant, found.connection],
  );
  const [connection] = await held(client, tenant, now, { user, id: found.connection });
  if (!enabled.rows.length || !connection) return ended;
  if (!permits(connection.client)) return refused({ code: 'assistant_not_allowed', message: 'this assistant is no longer allowed' });
  return undefined;
}

export async function confirmProposal(database: Database, asked: Confirming): Promise<CodingSaved | Refused> {
  const { tenant, user, proposal, seen, maxAgeDays, now, late } = asked;
  const found = await database.withTenant(tenant, (client) => open(client, asked));
  if (!found) return gone;
  const { line, other, parts, contact, note, plan, assistant } = found;
  const within = async (client: PoolClient) => {
    const stopped = await mayBook(client, asked, found);
    if (stopped) return stopped;
    if (!(await open(client, asked, 'FOR UPDATE'))) return gone;
    if (seen !== plan) return refused({ code: 'plan_changed', message: 'the proposal is not the one shown: look at it again' });
    return async (posting: string) => {
      await client.query('UPDATE assistant_proposals SET confirmed_at = $3, posting_id = $4 WHERE tenant_id = $1 AND id = $2', [
        tenant,
        proposal,
        now,
        posting,
      ]);
      await record(client, { tenant, at: now, by: { user }, action: 'proposal_confirmed', subject: line, assistant });
    };
  };
  const about = { contact: contact ?? undefined, note: note ?? undefined };
  const by = { by: { user }, now, seen, maxAgeDays, late, within };
  const saved = other
    ? await saveConversion(database, tenant, { out: line, in: other }, { ...by, apart: true, digest: proposedConversion })
    : await saveCoding(database, tenant, line, parts, { ...by, digest: proposedDigest }, about);
  if ('refused' in saved) return saved;
  return { coding: { key: saved.key, state: 'pending' } };
}

export async function rejectProposal(database: Database, asked: Asked): Promise<Refused | undefined> {
  const { tenant, user, proposal, now } = asked;
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const found = await open(client, asked, 'FOR UPDATE');
    if (!found) return gone;
    await client.query('DELETE FROM assistant_proposals WHERE tenant_id = $1 AND id = $2', [tenant, proposal]);
    const { line, assistant } = found;
    await record(client, { tenant, at: now, by: { user }, action: 'proposal_rejected', subject: line, assistant });
    return undefined;
  });
}
