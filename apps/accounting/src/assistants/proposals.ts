import { randomUUID } from 'node:crypto';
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
  assistant: string;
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
  const expires = new Date(now.getTime() + proposalDays * 86_400_000);
  const full = await database.withTenant(tenant, async (client): Promise<Refused | undefined> => {
    await lockPostings(client, tenant);
    await client.query('DELETE FROM assistant_proposals WHERE tenant_id = $1 AND expires_at <= $2', [tenant, now]);
    const open = await client.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM assistant_proposals WHERE tenant_id = $1 AND user_id = $2 AND line_id <> $3',
      [tenant, user, line],
    );
    if (open.rows[0]!.count >= mostProposals) {
      return refused({ code: 'too_many_proposals', message: `${mostProposals} proposals are waiting: a person has to decide them first` });
    }
    await client.query('DELETE FROM assistant_proposals WHERE tenant_id = $1 AND line_id = $2', [tenant, line]);
    await client.query(
      `INSERT INTO assistant_proposals (tenant_id, id, line_id, user_id, assistant_id, parts, contact, note, plan, prepared_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        ...[tenant, randomUUID(), line, user, await assistantId(client, tenant, assistant)],
        ...[JSON.stringify(parts), about.contact && JSON.stringify(about.contact), about.note, plan, now, expires],
      ],
    );
    await record(client, { tenant, at: now, by: { user }, action: 'proposal_prepared', subject: line });
    return undefined;
  });
  return full ?? { expires: expires.toISOString(), ...shown };
}
