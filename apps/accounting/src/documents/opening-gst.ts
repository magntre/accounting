import type { Late } from '../books/first-open-day.ts';
import type { PoolClient } from 'pg';
import type { GstSource, OpeningGstView } from '../../../../libs/api/src/routes.ts';
import type { AccountRole } from '../../../../libs/api/src/account-roles.ts';
import { closedThrough } from '../books/closes.ts';
import { insertOpening, lockPostings, openingDate, standingOpenings, type OpeningLine } from '../books/opening-balances.ts';
import type { Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { invoiceBasisAtTheStart } from './tax-day.ts';
import { missingRoles, noRole } from '../tax/missing-role.ts';
import type { Actor } from '../users/events.ts';
import { postingsByKey } from '../outbox/by-key.ts';
import { typedInvoice } from './unheld.ts';

type Held = { role: AccountRole | 'opening_balances'; id: string; code: string };
type Balances = { tax: bigint; taxOpened: boolean; balancing: bigint };
export type OpeningGst = Balances & { date: string; currency: string; carried: bigint; held: bigint; difference: bigint };
export type Move = OpeningGst & { from: string; to: string; balancingCode: string; lines: OpeningLine[]; closed?: string };

export const atTheStart = `NOT ${typedInvoice('d')} AND NOT EXISTS (SELECT FROM bill_drafts b
    WHERE b.tenant_id = d.tenant_id AND b.id = d.id AND b.approved_at IS NOT NULL)
  AND NOT EXISTS (SELECT FROM ${postingsByKey('s', 'd.tenant_id', `'acc:inv/' || left(encode(sha256(convert_to(d.source_id, 'UTF8')), 'hex'), 32) || '/1'`)}
    WHERE s.state <> 'refused')`;

const itemsAtTheStart = (which: string) => `documents d
  JOIN document_lines l ON l.tenant_id = d.tenant_id AND l.document_id = d.id
  WHERE d.tenant_id = k.tenant_id AND d.kind IN ('invoice', 'bill') AND d.document_date <= $2
    AND d.removed_at ${which} AND ${atTheStart}`;

async function unsettledOpeningGst(client: PoolClient, tenant: string): Promise<OpeningGst | undefined> {
  const date = await openingDate(client, tenant);
  if (!date || (await invoiceBasisAtTheStart(client, tenant))) return undefined;
  const { rows } = await client.query<{ currency: string; taxed: boolean; carried: string; held: string; tax: string; taxOpened: boolean; balancing: string }>(
    `SELECT k.home_currency AS currency, items.carried::text AS carried, opening.held::text AS held,
       opening.tax::text AS tax, opening.tax_opened AS "taxOpened", opening.balancing::text AS balancing,
       CASE WHEN items.taxed THEN true WHEN opening.held = 0 THEN false
         ELSE EXISTS (SELECT FROM ${itemsAtTheStart('IS NOT NULL')} AND l.tax <> 0) END AS taxed
     FROM books k
     CROSS JOIN LATERAL (
       SELECT coalesce(bool_or(l.tax <> 0), false) AS taxed,
         coalesce(sum(CASE d.kind WHEN 'invoice' THEN 1 ELSE -1 END * coalesce(l.home_tax, l.tax)), 0) AS carried
       FROM ${itemsAtTheStart('IS NULL')}) items
     CROSS JOIN LATERAL (
       SELECT coalesce(sum(CASE x.side WHEN 'credit' THEN x.amount ELSE -x.amount END) FILTER (WHERE a.role = 'tax_pending'), 0) AS held,
         coalesce(sum(CASE x.side WHEN 'credit' THEN x.amount ELSE -x.amount END) FILTER (WHERE a.role = 'tax'), 0) AS tax,
         coalesce(sum(CASE x.side WHEN 'credit' THEN x.amount ELSE -x.amount END) FILTER (WHERE a.role = 'opening_balances'), 0) AS balancing,
         coalesce(bool_or(a.role = 'tax'), false) AS tax_opened
       FROM postings p
       JOIN posting_lines x ON x.tenant_id = p.tenant_id AND x.posting_id = p.id AND x.currency = k.home_currency
       JOIN accounts a ON a.tenant_id = x.tenant_id AND a.id = x.account_id AND a.role IN ('tax', 'tax_pending', 'opening_balances')
       WHERE p.tenant_id = k.tenant_id AND p.kind = 'opening' AND p.state <> 'refused' AND NOT EXISTS (
         SELECT FROM postings r
         WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state = 'booked')) opening
     WHERE k.tenant_id = $1`,
    [tenant, date],
  );
  const { currency, taxed, carried, held, tax, taxOpened, balancing } = rows[0]!;
  const difference = BigInt(carried) - BigInt(held);
  if (!taxed || !difference) return undefined;
  const balances = { tax: BigInt(tax), taxOpened, balancing: BigInt(balancing) };
  return { ...balances, date, currency, carried: BigInt(carried), held: BigInt(held), difference };
}

const openingItems = `SELECT d.id FROM documents d
  WHERE d.tenant_id = $1 AND d.id = ANY($2::uuid[]) AND d.document_date <= $3
    AND ${atTheStart}
    AND EXISTS (SELECT FROM document_lines l WHERE l.tenant_id = d.tenant_id AND l.document_id = d.id AND l.tax <> 0)`;

export async function unsettledItems(client: PoolClient, tenant: string, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const date = await openingDate(client, tenant);
  if (!date) return [];
  const { rows } = await client.query<{ id: string }>(openingItems, [tenant, ids, date]);
  if (!rows.length || !(await unsettledOpeningGst(client, tenant))) return [];
  return rows.map(({ id }) => id);
}

export async function openingGstView(database: Database, tenant: string): Promise<OpeningGstView | null> {
  const move = await planOpeningGst(database, tenant);
  if (!move) return null;
  if ('refused' in move) return { needs: move.refused[0]!.value! };
  const money = (amount: bigint) => ({ amount: String(amount), currency: move.currency });
  const { date, from, to, balancingCode, closed } = move;
  return {
    date,
    ...(closed && { closed }),
    carried: money(move.carried),
    held: money(move.held),
    difference: money(move.difference),
    tax: { code: move.difference > 0n ? from : to, balance: money(move.tax), opened: move.taxOpened },
    unpaid: move.difference > 0n ? to : from,
    opening: { code: balancingCode, balance: money(move.balancing) },
  };
}

export function moveOf(found: OpeningGst, accounts: Held[], source: GstSource = 'tax'): Move | Refused {
  const account = (role: Held['role']) => accounts.find((each) => each.role === role);
  const missing = missingRoles(account, 'tax', 'tax_pending');
  if (missing.length) return refused(noRole(...missing));
  const [other, pending] = [account(source)!, account('tax_pending')!];
  const [from, to] = found.difference > 0n ? [other, pending] : [pending, other];
  const amount = found.difference > 0n ? found.difference : -found.difference;
  const lines: OpeningLine[] = [
    { account: from.id, side: 'debit', amount },
    { account: to.id, side: 'credit', amount },
  ];
  return { ...found, from: from.code, to: to.code, balancingCode: account('opening_balances')!.code, lines };
}

async function judged(client: PoolClient, tenant: string, source?: GstSource): Promise<Move | Refused | undefined> {
  if ((await standingOpenings(client, tenant)).some(({ reversing }) => reversing)) return undefined;
  const found = await unsettledOpeningGst(client, tenant);
  if (!found) return undefined;
  const { rows } = await client.query<Held>(
    `SELECT role, id, code FROM accounts WHERE tenant_id = $1 AND role IN ('tax', 'tax_pending', 'opening_balances')`,
    [tenant],
  );
  const move = moveOf(found, rows, source);
  if ('refused' in move) return move;
  const closed = await closedThrough(client, tenant);
  return closed >= move.date ? { ...move, closed } : move;
}

export function shutOut({ date, closed }: { date: string; closed?: string }): Refused | undefined {
  if (!closed) return undefined;
  const message = `the books are closed through ${closed} and the move is dated ${date}: reopen them to before that day in Settings, Close the books, then book it`;
  return refused({ code: 'closed_books', message, value: closed });
}

export function lockedOut(date: string, { lockedThrough }: Late, undone: string): Refused | undefined {
  if (!lockedThrough || date > lockedThrough) return undefined;
  const message = `the books are locked through ${lockedThrough} and the move is dated ${date}: ${undone} while they are`;
  return refused({ code: 'period_locked', message, value: lockedThrough });
}

export async function planOpeningGst(database: Database, tenant: string, source?: GstSource): Promise<Move | Refused | undefined> {
  return database.withTenant(tenant, (client) => judged(client, tenant, source));
}

export async function saveOpeningGst(database: Database, tenant: string, seen: bigint, source: GstSource, by: Actor, late: Late = {}): Promise<string | Refused> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const move = await judged(client, tenant, source);
    if (move && 'refused' in move) return move;
    if (!move) return refused({ code: 'settled', message: 'there is nothing left to move' });
    const shut = shutOut(move) ?? lockedOut(move.date, late, 'it cannot be booked');
    if (shut) return shut;
    if (move.difference !== seen) {
      return refused({ code: 'difference', message: 'the difference is not the one that was shown: look again' });
    }
    return insertOpening(client, tenant, move, by, true);
  });
}
