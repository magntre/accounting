import type { PoolClient } from 'pg';
import { current, listed, uncoded } from '../bank/views.ts';
import type { Day } from '../countries/tax.ts';
import { bookBill, type Bill } from '../documents/approval.ts';
import { billBooks, taken } from '../documents/approve.ts';
import { draftColumns, fieldsOf } from '../documents/drafts.ts';
import { openingDate } from '../books/opening-balances.ts';
import { contactNamed, tidyName } from '../invoices/contacts.ts';
import { heldOwing } from '../invoices/held.ts';
import type { BillDraft } from '../../../../libs/api/src/routes.ts';
import { bookedAfter } from '../reports/booked-later.ts';
import { unsettledTo } from '../reports/reports.ts';

export type What = 'uncoded' | 'unbooked' | 'later' | 'draft' | 'held';
export type Seen = { what: What; code: string; amount: bigint; earlierYear: boolean; of?: string };

const entries = (what: What, postings: string, dated: string, only = 'true') => `
  SELECT '${what}' AS what, a.code, ${dated} < $4 AS "earlierYear",
    CASE l.side WHEN 'debit' THEN -l.amount ELSE l.amount END AS amount
  FROM ${postings} p
  JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id AND l.currency = $3
  JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
  WHERE p.tenant_id = $1 AND ${only}`;

const stillStands = `NOT EXISTS (SELECT FROM postings r WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id
    AND r.state IN ('pending', 'booked'))
  AND NOT EXISTS (SELECT FROM postings o WHERE o.tenant_id = p.tenant_id AND o.id = p.reverses_posting_id AND o.posting_date > $2)`;

const seenSql = `
  SELECT what, code, "earlierYear", sum(amount)::text AS amount
  FROM (
    SELECT 'uncoded' AS what, a.code, false AS "earlierYear", -v.amount AS amount
    FROM ${listed}
    JOIN accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id
    WHERE v.tenant_id = $1 AND v.currency = $3 AND v.line_date <= $2 AND l.removed_at IS NULL AND ${current} AND ${uncoded}
    UNION ALL ${entries('unbooked', `(SELECT p.* ${unsettledTo} AND p.state = 'pending')`, 'coalesce(p.true_date, p.posting_date)')}
    UNION ALL ${entries('later', 'postings', 'p.true_date', `${bookedAfter} AND ${stillStands}`)}
  ) seen
  GROUP BY what, code, "earlierYear"
  ORDER BY what, code, "earlierYear"`;

const waitingDrafts = `SELECT ${draftColumns}, contact_id AS "contactId" FROM bill_drafts
  WHERE tenant_id = $1 AND discarded_at IS NULL AND approved_at IS NULL AND bill_date <= $2
  ORDER BY bill_date, id`;

export function billReasons({ date, entry, party }: Bill, accounts: { id: string; code: string }[], yearFrom: Day, number?: string | null): Seen[] {
  const codes = new Map(accounts.map(({ id, code }) => [id, code]));
  return entry.lines.map(({ account, side, amount }) => ({
    what: 'draft',
    of: `${[party, number].filter(Boolean).join(' ')} of ${date}`,
    code: codes.get(account)!,
    amount: side === 'debit' ? -amount : amount,
    earlierYear: date < yearFrom,
  }));
}

async function draftReasons(client: PoolClient, tenant: string, date: Day, currency: string, yearFrom: Day): Promise<Seen[]> {
  const { rows } = await client.query<BillDraft & { contactId: string | null }>(waitingDrafts, [tenant, date]);
  if (!rows.length) return [];
  const books = await billBooks(client, tenant);
  if ('refused' in books) return [];
  const seen: Seen[] = [];
  for (const { contactId, ...draft } of rows) {
    const bill = bookBill(draft.id, fieldsOf(draft), 'held', books.context);
    if ('refused' in bill || bill.currency !== currency) continue;
    const known = contactId ?? (await contactNamed(client, tenant, tidyName(bill.party)))?.id ?? null;
    if (await taken(client, tenant, draft.id, bill, known)) continue;
    seen.push(...billReasons(bill, books.accounts, yearFrom, draft.number));
  }
  return seen;
}

async function heldReasons(client: PoolClient, tenant: string, date: Day, currency: string): Promise<Seen[]> {
  const owing = await heldOwing(client, tenant, date, currency, await openingDate(client, tenant));
  if (!owing) return [];
  const { rows } = await client.query<{ code: string }>("SELECT code FROM accounts WHERE tenant_id = $1 AND role = 'receivable'", [tenant]);
  return rows.map(({ code }) => ({ what: 'held', code, amount: -owing, earlierYear: false }));
}

export async function seenReasons(client: PoolClient, tenant: string, date: Day, currency: string, yearFrom: Day): Promise<Seen[]> {
  const { rows } = await client.query<Omit<Seen, 'amount'> & { amount: string }>(seenSql, [tenant, date, currency, yearFrom]);
  const booked = rows.map((row) => ({ ...row, amount: BigInt(row.amount) }));
  const drafts = await draftReasons(client, tenant, date, currency, yearFrom);
  return [...booked, ...drafts, ...(await heldReasons(client, tenant, date, currency))];
}
