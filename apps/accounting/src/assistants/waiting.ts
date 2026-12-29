import type { CodingPlan, ConversionPlan, WaitingProposal } from '../../../../libs/api/src/routes.ts';
import type { Annotation } from '../bank/annotation.ts';
import type { Part } from '../bank/parts.ts';
import { proposedDigest } from '../bank/coding.ts';
import { shownConversion } from '../bank/conversion-screen.ts';
import { proposedConversion } from '../bank/conversion.ts';
import { shownPlan } from '../bank/submit-coding.ts';
import type { Late } from '../books/first-open-day.ts';
import type { Database } from '../database/database.ts';
import { decimalsOf } from '../money.ts';
import { held } from './connections.ts';

type Asked = { tenant: string; user: string; maxAgeDays: number; now: Date; permits: (assistant: string) => boolean; late?: Late };

type Row = {
  id: string;
  plan: string;
  parts: Part[];
  contact: Annotation['contact'] | null;
  note: string | null;
  assistant: string;
  connection: string;
  expires: Date;
  line: string;
  account: string;
  date: string;
  amount: string;
  currency: string;
  description: string;
  other: string | null;
};

type Line = WaitingProposal['line'];

export async function waitingProposals(database: Database, { tenant, user, maxAgeDays, now, permits, late }: Asked): Promise<WaitingProposal[]> {
  const { rows, others, connected } = await database.withTenant(tenant, async (client) => {
    const found = await client.query<Row>(
      `SELECT p.id, p.plan, p.parts, p.contact, p.note, c.client AS assistant, p.connection, p.expires_at AS expires,
         l.id AS line, b.label AS account, v.line_date::text AS date, v.amount::text AS amount, v.currency, v.description,
         p.other_line_id AS other
       FROM assistant_proposals p
       JOIN assistant_clients c ON c.tenant_id = p.tenant_id AND c.id = p.assistant_id
       JOIN bank_lines l ON l.tenant_id = p.tenant_id AND l.id = p.line_id
       JOIN bank_accounts b ON b.tenant_id = l.tenant_id AND b.id = l.bank_account_id
       JOIN LATERAL (SELECT line_date, amount, currency, description FROM bank_line_versions
         WHERE tenant_id = l.tenant_id AND line_id = l.id ORDER BY number DESC LIMIT 1) v ON true
       WHERE p.tenant_id = $1 AND p.user_id = $2 AND p.expires_at > $3 AND p.posting_id IS NULL
       ORDER BY p.prepared_at, p.id`,
      [tenant, user, now],
    );
    const paired = await client.query<Omit<Line, 'amount' | 'decimals'> & { amount: string; currency: string }>(
      `SELECT l.id, b.label AS account, v.line_date::text AS date, v.amount::text AS amount, v.currency, v.description
       FROM bank_lines l
       JOIN bank_accounts b ON b.tenant_id = l.tenant_id AND b.id = l.bank_account_id
       JOIN LATERAL (SELECT line_date, amount, currency, description FROM bank_line_versions
         WHERE tenant_id = l.tenant_id AND line_id = l.id ORDER BY number DESC LIMIT 1) v ON true
       WHERE l.tenant_id = $1 AND l.id = ANY($2::uuid[])`,
      [tenant, found.rows.flatMap(({ other }) => other ?? [])],
    );
    const others = new Map(paired.rows.map((row) => [row.id, shownLine(row)]));
    const connections = await held(client, tenant, now, { user });
    return { rows: found.rows, others, connected: new Map(connections.map(({ id, client }) => [id, client])) };
  });
  const waiting: WaitingProposal[] = [];
  for (const row of rows) {
    const { id, plan, parts, contact, note, assistant, connection, expires, line, other } = row;
    const about = { contact: contact ?? undefined, note: note ?? undefined };
    const planned = other
      ? await shownConversion(database, { tenant, line, other, maxAgeDays, late, digest: proposedConversion })
      : await shownPlan(database, { tenant, line, parts, maxAgeDays, about, late, digest: proposedDigest });
    const current = 'refused' in planned ? null : planned;
    const problems = 'refused' in planned ? planned.refused.map(({ code, row: at, value }) => ({ code, row: at, ...(value && { value }) })) : [];
    if (current && current.plan !== plan) problems.push({ code: 'books_moved', row: undefined });
    const client = connected.get(connection);
    if (client === undefined) problems.push({ code: 'connection_ended', row: undefined });
    else if (!permits(client)) problems.push({ code: 'assistant_not_allowed', row: undefined });
    waiting.push({
      ...{ id, plan, assistant, expires: expires.toISOString(), problems },
      coding: other ? null : (current as CodingPlan | null),
      ...(other && { conversion: { other: others.get(other)!, plan: current as ConversionPlan | null } }),
      line: shownLine({ ...row, id: line }),
    });
  }
  return waiting;
}

function shownLine({ id, account, date, amount, currency, description }: Pick<Row, 'account' | 'date' | 'amount' | 'currency' | 'description'> & { id: string }): Line {
  return { id, account, date, amount: { amount, currency }, decimals: decimalsOf(currency), description };
}
