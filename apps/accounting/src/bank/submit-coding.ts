import type { CodingPlan, CodingSaved, CodingState, CodingUndone, LineCoding } from '../../../../libs/api/src/routes.ts';
import { planReversal, saveReversal } from '../books/reversal.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { record } from '../users/events.ts';
import type { Annotation } from './annotation.ts';
import { planCoding, planDigest, saveCoding, storedLine } from './coding.ts';
import type { Part } from './parts.ts';

const moneyIn = (currency: string) => (amount: bigint | string) => ({ amount: String(amount), currency });

type Asked = { tenant: string; line: string; parts: Part[]; maxAgeDays: number; about?: Annotation };

export async function shownPlan(database: Database, { tenant, line, parts, maxAgeDays, about }: Asked): Promise<CodingPlan | Refused> {
  const planned = await planCoding(database, tenant, line, parts, maxAgeDays, about);
  if ('refused' in planned) return planned;
  const money = moneyIn(planned.currency);
  return {
    plan: planDigest(line, planned),
    date: planned.date,
    amount: money(planned.amount),
    rate: planned.valued?.rate ?? null,
    entry: planned.lines.map(({ account, side, amount, currency = planned.currency }) => {
      const value = moneyIn(currency)(amount);
      return { code: planned.codes.get(account)!, name: planned.names.get(account)!, side, amount: value };
    }),
    tax: planned.rows.map(({ position, code, net, tax, gross }) => {
      return { row: position, code, net: money(net), tax: money(tax), gross: money(gross) };
    }),
    paid: planned.paid.map(({ position, kind, number, amount, currency, tax, taxCurrency }) => {
      return { row: position, kind, number, amount: moneyIn(currency)(amount), tax: moneyIn(taxCurrency)(tax) };
    }),
    contact: planned.contact ? { id: planned.contact.id ?? null, name: planned.contact.name } : null,
    note: planned.note ?? null,
    warnings: planned.warnings,
    hints: planned.hints,
  };
}

export type Submission = Asked & { user: string; seen: string };

export async function submitCoding(
  database: Database,
  { tenant, user, line, parts, seen, maxAgeDays, about }: Submission,
): Promise<CodingSaved | Refused> {
  const saved = await saveCoding(database, tenant, line, parts, { by: { user }, now: new Date(), seen, maxAgeDays }, about);
  if ('refused' in saved) return saved;
  return { coding: { key: saved.key, state: 'pending' } };
}

type Undone = { tenant: string; user: string; line: string; key: string };

export async function submitUndo(database: Database, { tenant, user, line, key }: Undone): Promise<CodingUndone | Refused | undefined> {
  if (!isUuid(line)) return undefined;
  const found = await database.withTenant(tenant, async (client) => {
    if (!(await storedLine(client, tenant, line))) return undefined;
    const { rows } = await client.query<{ state: CodingState; released: boolean; undone: boolean }>(
      `SELECT p.state, m.released_at IS NOT NULL AS released, EXISTS (SELECT FROM postings r WHERE r.tenant_id = p.tenant_id
         AND r.reverses_posting_id = p.id AND r.state = 'booked') AS undone
       FROM bank_matches m JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
       WHERE m.tenant_id = $1 AND m.line_id = $2 AND p.external_id = $3`,
      [tenant, line, key],
    );
    return { coding: rows.at(0) };
  });
  if (!found) return undefined;
  const { coding } = found;
  if (coding?.undone) return { undo: { state: 'booked' } };
  if (!coding || coding.released) {
    return refused({ code: 'not_coded', message: 'the line has no coding with this key that counts' });
  }
  if (coding.state === 'pending') {
    return refused({ code: 'coding_pending', message: 'the coding is not booked yet: undo it once it is' });
  }
  const original = await planReversal(database, tenant, key);
  if ('refused' in original) return original;
  const event = { tenant, at: new Date(), by: { user }, action: 'undone' as const, subject: line };
  const id = await saveReversal(database, tenant, original, (client) => record(client, event));
  if (typeof id !== 'string') return id;
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ state: CodingState }>('SELECT state FROM postings WHERE tenant_id = $1 AND id = $2', [
      tenant,
      id,
    ]);
    return { undo: { state: rows[0].state } };
  });
}

type Row = Pick<NonNullable<LineCoding['coding']>, 'key' | 'state' | 'refusal' | 'note'> & {
  id: string;
  released: boolean;
  contactId: string | null;
  contactName: string | null;
};

export async function lineCoding(database: Database, tenant: string, line: string): Promise<LineCoding | undefined> {
  if (!isUuid(line)) return undefined;
  return database.withTenant(tenant, async (client) => {
    const found = await client.query('SELECT FROM bank_lines WHERE tenant_id = $1 AND id = $2 AND removed_at IS NULL', [
      tenant,
      line,
    ]);
    if (!found.rows.length) return undefined;
    const { rows } = await client.query<Row>(
      `SELECT p.id, p.external_id AS key, p.state, p.refusal, m.released_at IS NOT NULL AS released,
         m.note, m.contact_id AS "contactId", m.contact_name AS "contactName"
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
    const undo = await client.query<{ state: CodingState; refusal: string | null }>(
      `SELECT state, refusal FROM postings WHERE tenant_id = $1 AND reverses_posting_id = $2
       ORDER BY created_at DESC, id DESC LIMIT 1`,
      [tenant, latest.id],
    );
    const { key, state, refusal, note, contactId, contactName } = latest;
    return {
      coding: {
        key,
        state,
        refusal,
        contact: contactId === null ? null : { id: contactId, name: contactName! },
        note,
        entry: entry.rows.map(({ currency, amount, ...line }) => ({ ...line, amount: moneyIn(currency)(amount) })),
        undo: undo.rows.at(0) ?? null,
      },
    };
  });
}
