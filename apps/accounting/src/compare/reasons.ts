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
import { reversedBy } from '../reports/owed.ts';
import { unsettledTo } from '../reports/reports.ts';
import type { Open } from './trial-balance.ts';
import { postingsByKey } from '../outbox/by-key.ts';

export type What = 'uncoded' | 'unbooked' | 'later' | 'draft' | 'held' | 'missing';
export type Seen = { what: What; code: string; amount: bigint; earlierYear: boolean; key?: string; of?: string };

const entries = (what: What, postings: string, dated: string, only = 'true') => `
  SELECT '${what}' AS what, a.code, ${dated} < $4 AS "earlierYear",
    p.id::text AS key, p.kind || ' entry of ' || (${dated})::text AS of,
    CASE l.side WHEN 'debit' THEN -l.amount ELSE l.amount END AS amount
  FROM ${postings} p
  JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id AND l.currency = $3
  JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
  WHERE p.tenant_id = $1 AND ${only}`;

const stillStands = `NOT EXISTS (SELECT FROM postings r WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id
    AND r.state IN ('pending', 'booked'))
  AND NOT EXISTS (SELECT FROM postings o WHERE o.tenant_id = p.tenant_id AND o.id = p.reverses_posting_id AND o.posting_date > $2)`;

const seenSql = `
  SELECT what, code, "earlierYear", key, of, sum(amount)::text AS amount
  FROM (
    SELECT 'uncoded' AS what, a.code, false AS "earlierYear", NULL AS key, NULL AS of, -v.amount AS amount
    FROM ${listed}
    JOIN accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id
    WHERE v.tenant_id = $1 AND v.currency = $3 AND v.line_date <= $2 AND l.removed_at IS NULL AND ${current} AND ${uncoded}
    UNION ALL ${entries('unbooked', `(SELECT p.* ${unsettledTo} AND p.state = 'pending')`, 'coalesce(p.true_date, p.posting_date)')}
    UNION ALL ${entries('later', 'postings', 'p.true_date', `${bookedAfter} AND ${stillStands}`)}
  ) seen
  GROUP BY what, code, "earlierYear", key, of
  ORDER BY what, of, key, code`;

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
    seen.push(...billReasons(bill, books.accounts, yearFrom, draft.number).map((reason) => ({ ...reason, key: draft.id })));
  }
  return seen;
}

async function heldReasons(client: PoolClient, tenant: string, date: Day, currency: string): Promise<Seen[]> {
  const owing = await heldOwing(client, tenant, date, currency, await openingDate(client, tenant));
  if (!owing) return [];
  const { rows } = await client.query<{ code: string }>("SELECT code FROM accounts WHERE tenant_id = $1 AND role = 'receivable'", [tenant]);
  return rows.map(({ code }) => ({ what: 'held', code, amount: -owing, earlierYear: false }));
}

const documentEntries = `
  SELECT d.id AS key, a.code, a.role, p.posting_date < $4 AS "earlierYear",
    sum(CASE l.side WHEN 'debit' THEN l.amount ELSE -l.amount END)::text AS amount
  FROM documents d
  CROSS JOIN LATERAL ${postingsByKey('p', 'd.tenant_id', `CASE d.kind WHEN 'bill' THEN 'acc:bill/' || d.id || '/1'
    ELSE 'acc:inv/' || left(encode(sha256(convert_to(d.source_id, 'UTF8')), 'hex'), 32) || '/1' END`)}
  JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id AND l.currency = $3
  JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
  WHERE d.tenant_id = $1 AND d.id = ANY($5::uuid[]) AND p.state = 'booked' AND p.posting_date <= $2
    AND NOT ${reversedBy('p')}
  GROUP BY d.id, a.code, a.role, p.posting_date
  ORDER BY d.id, a.code`;

type DocumentLine = { key: string; code: string; role: string | null; earlierYear: boolean; amount: string };

export function wholeEntries(documents: Open[], lines: DocumentLine[]): Seen[] {
  const byDocument = Map.groupBy(lines, ({ key }) => key);
  return documents.flatMap(({ id, kind, number, party, date, total }) => {
    const own = byDocument.get(id) ?? [];
    const control = own.find(({ role }) => role === (kind === 'invoice' ? 'receivable' : 'payable'));
    const owed = BigInt(total) * (kind === 'invoice' ? 1n : -1n);
    if (!control || BigInt(control.amount) !== owed) return [];
    const of = `${kind} ${kind === 'bill' ? `${party} ` : ''}${number} of ${date}`;
    return own.map(({ code, earlierYear, amount }) => ({ what: 'missing', key: id, of, code, earlierYear, amount: BigInt(amount) }));
  });
}

export async function missingReasons(client: PoolClient, tenant: string, date: Day, currency: string, yearFrom: Day, open: Open[]): Promise<Seen[]> {
  const unpaid = open.filter((document) => document.currency === currency && BigInt(document.paid) === 0n);
  if (!unpaid.length) return [];
  const { rows } = await client.query<DocumentLine>(documentEntries, [tenant, date, currency, yearFrom, unpaid.map(({ id }) => id)]);
  return wholeEntries(unpaid, rows);
}

export async function seenReasons(client: PoolClient, tenant: string, date: Day, currency: string, yearFrom: Day): Promise<Seen[]> {
  const { rows } = await client.query<Omit<Seen, 'amount'> & { amount: string }>(seenSql, [tenant, date, currency, yearFrom]);
  const booked = rows.map(({ key, of, amount, ...row }) => ({ ...row, ...(key ? { key, of } : {}), amount: BigInt(amount) }));
  const drafts = await draftReasons(client, tenant, date, currency, yearFrom);
  return [...booked, ...drafts, ...(await heldReasons(client, tenant, date, currency))];
}
