import type { CodingPlan, CodingSaved, LineCoding } from '../../../../libs/api/src/routes.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import type { Refused } from '../refusal.ts';
import { planCoding, planDigest, saveCoding } from './coding.ts';
import type { Part } from './parts.ts';

const moneyIn = (currency: string) => (amount: bigint | string) => ({ amount: String(amount), currency });

export async function shownPlan(database: Database, tenant: string, line: string, parts: Part[]): Promise<CodingPlan | Refused> {
  const planned = await planCoding(database, tenant, line, parts);
  if ('refused' in planned) return planned;
  const money = moneyIn(planned.currency);
  return {
    plan: planDigest(line, planned),
    date: planned.date,
    amount: money(planned.amount),
    entry: planned.lines.map(({ account, side, amount }) => {
      return { code: planned.codes.get(account)!, name: planned.names.get(account)!, side, amount: money(amount) };
    }),
    tax: planned.rows.map(({ position, code, net, tax, gross }) => {
      return { row: position, code, net: money(net), tax: money(tax), gross: money(gross) };
    }),
    paid: planned.paid.map(({ position, kind, number, amount, tax }) => {
      return { row: position, kind, number, amount: money(amount), tax: money(tax) };
    }),
    warnings: planned.warnings,
    hints: planned.hints,
  };
}

export type Submission = { tenant: string; user: string; line: string; parts: Part[]; seen: string };

export async function submitCoding(
  database: Database,
  { tenant, user, line, parts, seen }: Submission,
): Promise<CodingSaved | Refused> {
  const saved = await saveCoding(database, tenant, line, parts, { by: { user }, now: new Date(), seen });
  if ('refused' in saved) return saved;
  return { coding: { key: saved.key, state: 'pending' } };
}

type Row = Omit<NonNullable<LineCoding['coding']>, 'entry'> & { id: string; released: boolean };

export async function lineCoding(database: Database, tenant: string, line: string): Promise<LineCoding | undefined> {
  if (!isUuid(line)) return undefined;
  return database.withTenant(tenant, async (client) => {
    const found = await client.query('SELECT FROM bank_lines WHERE tenant_id = $1 AND id = $2 AND removed_at IS NULL', [
      tenant,
      line,
    ]);
    if (!found.rows.length) return undefined;
    const { rows } = await client.query<Row>(
      `SELECT p.id, p.external_id AS key, p.state, p.refusal, m.released_at IS NOT NULL AS released
       FROM bank_matches m JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
       WHERE m.tenant_id = $1 AND m.line_id = $2 ORDER BY p.created_at DESC, p.id DESC LIMIT 1`,
      [tenant, line],
    );
    const latest = rows.at(0);
    if (!latest || (latest.released && latest.state !== 'refused')) return { coding: null };
    const entry = await client.query<{ code: string; name: string; side: 'debit' | 'credit'; amount: string; currency: string }>(
      `SELECT a.code, a.name, l.side, l.amount::text AS amount, l.currency
       FROM posting_lines l JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
       WHERE l.tenant_id = $1 AND l.posting_id = $2 ORDER BY l.position`,
      [tenant, latest.id],
    );
    const { key, state, refusal } = latest;
    return {
      coding: {
        key,
        state,
        refusal,
        entry: entry.rows.map(({ currency, amount, ...line }) => ({ ...line, amount: moneyIn(currency)(amount) })),
      },
    };
  });
}
