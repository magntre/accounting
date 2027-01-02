import { closingOn, creditsOnceBooked } from '../documents/credited.ts';
import { reversedBy } from '../reports/owed.ts';
import { invoiceBasisAtTheStart, returnedBefore } from '../documents/tax-day.ts';
import { claimedTax } from './adjustment.ts';
import { status } from '@grpc/grpc-js';
import type { PoolClient } from 'pg';
import type { Kind } from '../documents/items.ts';
import type { Money, TaxAccountCheck } from '../../../../libs/api/src/routes.ts';
import { CallError } from '../../../../libs/platform-target/src/index.ts';
import type { Day } from '../countries/tax.ts';
import type { Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { billBookedAfter, bookedLater, lateRows, type LateRow } from '../reports/booked-later.ts';
import { noRole } from './missing-role.ts';
import { books } from '../reports/reports.ts';
import type { ChartAccount, Reads } from '../reports/trial-balance.ts';
import { counts } from './filed.ts';
import { postingsByKey } from '../outbox/by-key.ts';

const firstDay = '1900-01-01';
const pageLines = 1000;
export const mostLines = 100_000;
export const mostReadMillis = 20_000;
export const mostListed = 10_000;
const currency = 'NZD';

export type Line = { entryId: string; key: string; date: Day; currency: string; credit: bigint };
export type Posted = {
  entryId: string;
  kind: string;
  date: Day;
  due: string;
  bankLineId: string | null;
  bankAccountId: string | null;
  description: string | null;
};
export type Recorded = { start: Day; end: Day; toPay: string; items: string; entryIds: string[] };

export type Read = {
  date: Day;
  account: { code: string; name: string };
  lines: Line[];
  posted: Posted[];
  returns: Recorded[];
  pending: { ledger: bigint; documents: UnpaidTax[]; deposits?: bigint } | null;
  late?: LateRow[];
  closed?: ClosedCredit[];
  unsettled: TaxAccountCheck['unsettled'];
};

const money = (amount: bigint, held = currency): Money => ({ amount: String(amount), currency: held });
const total = (amounts: bigint[]) => amounts.reduce((sum, amount) => sum + amount, 0n);

function pendingView({ ledger, documents, deposits = 0n }: NonNullable<Read['pending']>) {
  const sum = total(documents.map(({ tax }) => tax));
  return {
    ledger: money(ledger),
    documents: money(sum),
    ...(deposits && { deposits: money(deposits) }),
    difference: money(ledger - sum + deposits),
    by: documents.slice(0, mostListed).map(({ tax, ...document }) => ({ ...document, amount: money(tax) })),
    unlisted: Math.max(0, documents.length - mostListed),
  };
}

export function buildTaxAccountCheck({ date, account, lines, posted, returns, pending, late = [], closed = [], unsettled }: Read): TaxAccountCheck {
  const later = bookedLater(late.filter(({ role }) => role === 'tax'), true);
  const ours = new Set(posted.map(({ entryId }) => entryId));
  const moved = new Map<string, bigint>();
  for (const { entryId, credit } of lines.filter((line) => line.currency === currency)) {
    moved.set(entryId, (moved.get(entryId) ?? 0n) + credit);
  }
  const of = (entryId: string) => moved.get(entryId) ?? 0n;
  const opening = posted.filter(({ kind }) => kind === 'opening');
  const rounding = posted.filter(({ kind }) => kind === 'return');
  const rest = posted.filter(({ kind }) => kind !== 'opening' && kind !== 'return');
  const movements = rest
    .map((entry) => ({ ...entry, amount: of(entry.entryId) - BigInt(entry.due) }))
    .filter(({ amount }) => amount !== 0n);
  const others = lines.filter(({ entryId }) => !ours.has(entryId));
  const spent = new Set<string>();
  const settled = (end: Day, toPay: bigint) => {
    const paid = movements.find(
      ({ entryId, bankLineId, date, amount }) => bankLineId && date > end && amount === -toPay && !spent.has(entryId),
    );
    if (!paid) return null;
    spent.add(paid.entryId);
    return { date: paid.date, entryId: paid.entryId };
  };
  return {
    ...(later && { bookedLater: later }),
    date,
    account,
    balance: money(total([...moved.values()])),
    opening: money(total(opening.map(({ entryId }) => of(entryId)))),
    dues: money(total(rest.map(({ due }) => BigInt(due)))),
    rounding: money(total(rounding.map(({ entryId }) => of(entryId)))),
    coded: money(total(movements.map(({ amount }) => amount))),
    movements: movements.map(({ date, entryId, bankLineId, bankAccountId, description, amount }) => ({
      date,
      entryId,
      bankLineId,
      bankAccountId: bankLineId && bankAccountId,
      description,
      amount: money(amount),
    })),
    others: others.map(({ date, entryId, key, currency, credit }) => ({ date, entryId, key, amount: money(credit, currency) })),
    returns: returns.map(({ start, end, toPay, items, entryIds }) => ({
      period: { start, end },
      toPay: money(BigInt(toPay)),
      difference: money(BigInt(toPay) - BigInt(items) - total(entryIds.map(of))),
      settled: settled(end, BigInt(toPay)),
    })),
    pending: pending && pendingView(pending),
    ...(closed.length && {
      closingRounding: closed.map(roundingListed),
    }),
    unsettled,
  };
}

const signed = (amount: string) => `CASE t.direction WHEN 'purchase' THEN -${amount} ELSE ${amount} END`;

const duesOf = `tax_dues d JOIN tax_rows t ON t.tenant_id = d.tenant_id AND t.id = d.tax_row_id`;

const postedUpTo = `SELECT p.entry_id AS "entryId", coalesce(o.kind, p.kind) AS kind, p.posting_date::text AS date,
    coalesce(u.due, 0)::text AS due,
    CASE WHEN m.released_at IS NULL THEN m.line_id END AS "bankLineId", v.bank_account_id AS "bankAccountId",
    coalesce(v.description, j.reason) AS description
  FROM postings p
  LEFT JOIN postings o ON o.tenant_id = p.tenant_id AND o.id = p.reverses_posting_id
  LEFT JOIN LATERAL (SELECT sum(${signed(claimedTax('d'))}) AS due FROM ${duesOf}
    WHERE d.tenant_id = p.tenant_id AND d.posting_id = p.id) u ON true
  LEFT JOIN bank_matches m ON m.tenant_id = p.tenant_id AND m.posting_id = coalesce(p.reverses_posting_id, p.id) AND m.leg = 1
  LEFT JOIN bank_line_versions v ON v.tenant_id = m.tenant_id AND v.line_id = m.line_id AND v.number = m.line_version
  LEFT JOIN journals j ON j.tenant_id = p.tenant_id AND j.posting_id = coalesce(p.reverses_posting_id, p.id)
  WHERE p.tenant_id = $1 AND p.state = 'booked' AND p.posting_date <= $2
    AND (p.entry_id = ANY($3)
      OR EXISTS (SELECT FROM tax_dues x WHERE x.tenant_id = p.tenant_id AND x.posting_id = p.id))
  ORDER BY p.posting_date, p.created_at, p.id`;

const returnsUpTo = `SELECT r.period_start::text AS start, r.period_end::text AS "end",
    ((r.boxes ->> '15')::bigint - CASE WHEN EXISTS (SELECT FROM tax_returns e WHERE e.tenant_id = r.tenant_id
        AND e.registration_id = r.registration_id AND e.period_end = r.period_end AND e.state = 'external') THEN 0
      ELSE coalesce(lag((r.boxes ->> '15')::bigint)
        OVER (PARTITION BY r.registration_id, r.period_end ORDER BY r.version), 0) END)::text AS "toPay",
    coalesce((SELECT sum(${signed(claimedTax('d'))}) FROM return_items i
      JOIN ${duesOf} ON d.tenant_id = i.tenant_id AND d.id = i.due_id
      WHERE i.tenant_id = r.tenant_id AND i.return_id = r.id), 0)::text AS items,
    ARRAY(SELECT p.entry_id FROM ${postingsByKey('p', 'r.tenant_id', `'acc:ret/' || r.id::text`)}
      WHERE p.state = 'booked') AS "entryIds"
  FROM tax_returns r WHERE r.tenant_id = $1 AND r.period_end <= $2 AND r.boxes IS NOT NULL
    AND ${counts('r')}
  ORDER BY r.period_end, r.version`;

const taxWaiting = signed('(t.home_tax - coalesce(u.tax, 0) - coalesce(n.tax, 0))');

const unpaidByDocument = `SELECT c.id, c.kind, c.number, c.party, c.document_date::text AS date, sum(${taxWaiting})::text AS tax
  FROM tax_rows t
  JOIN documents c ON c.tenant_id = t.tenant_id AND c.id = t.document_id
  LEFT JOIN LATERAL (SELECT sum(${claimedTax('d')}) AS tax FROM tax_dues d
    JOIN postings p ON p.tenant_id = d.tenant_id AND p.id = d.posting_id AND p.state = 'booked' AND p.posting_date <= $2
    WHERE d.tenant_id = t.tenant_id AND d.tax_row_id = t.id) u ON true
  LEFT JOIN LATERAL (SELECT sum(coalesce(c.home_tax, c.tax)) AS tax FROM (${creditsOnceBooked}) c
    JOIN postings p ON p.tenant_id = c.tenant_id AND p.id = c.posting_id AND p.state = 'booked' AND p.posting_date <= $2
    WHERE NOT ${reversedBy('p')} AND c.tenant_id = t.tenant_id AND c.document_id = t.document_id AND c.position = t.position) n ON true
  WHERE t.tenant_id = $1 AND c.removed_at IS NULL AND c.document_date <= $2 AND NOT ${returnedBefore('c')}
    AND NOT ${billBookedAfter('c', '$2')}
  GROUP BY c.tenant_id, c.id
  HAVING sum(${taxWaiting}) <> 0
  ORDER BY c.document_date, c.number, c.id`;

const closedUpTo = `SELECT d.id, d.kind, d.number, n.number AS credit, p.posting_date::text AS date, z.said ->> 'tax' AS tax
  FROM credit_notes n
  JOIN postings p ON p.tenant_id = n.tenant_id AND p.id = n.posting_id AND p.state = 'booked' AND p.posting_date <= $2
  JOIN documents d ON d.tenant_id = n.tenant_id AND d.id = n.document_id
  CROSS JOIN LATERAL (SELECT ${closingOn('p')} AS said) z
  WHERE n.tenant_id = $1 AND NOT ${reversedBy('p')} AND NOT (z.said ->> 'box')::boolean AND z.said ->> 'tax' <> '0'
  ORDER BY p.posting_date, n.number, n.id`;

export type ClosedCredit = { id: string; kind: Kind; number: string; credit: string; date: Day; tax: bigint };

export const roundingListed = ({ tax, kind, ...credit }: ClosedCredit) =>
  ({ ...credit, kind, amount: money(kind === 'bill' ? -tax : tax) });

export type UnpaidTax = { id: string; kind: Kind; number: string; party: string; date: Day; tax: bigint };

export async function unpaidTax(client: PoolClient, tenant: string, date: Day): Promise<UnpaidTax[]> {
  const { rows } = await client.query<Omit<UnpaidTax, 'tax'> & { tax: string }>(unpaidByDocument, [tenant, date]);
  return rows.map(({ tax, ...document }) => ({ ...document, tax: BigInt(tax) }));
}

const taxOnDeposits = `SELECT coalesce(sum(t.home_tax), 0)::text AS tax
  FROM (SELECT tenant_id, match_id, position FROM money_held WHERE tenant_id = $1
    UNION ALL SELECT tenant_id, match_id, position FROM money_held_use WHERE tenant_id = $1) h
  JOIN tax_rows t ON t.tenant_id = h.tenant_id AND t.match_id = h.match_id AND t.position = h.position
  JOIN bank_matches m ON m.tenant_id = t.tenant_id AND m.id = t.match_id
  JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id AND p.state = 'booked' AND p.posting_date <= $2
  WHERE NOT EXISTS (SELECT FROM postings r
    WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state = 'booked' AND r.posting_date <= $2)`;

type Account = ChartAccount & { role: string | null };

const tooLarge = (message: string) => refused({ code: 'too_large', message });

export async function allLines(
  ledger: Reads,
  { tenant, ledgerId, account, to, named = 'the tax account' }: { tenant: string; ledgerId: string; account: string; to: Day; named?: string },
  now: () => number = Date.now,
): Promise<Line[] | Refused> {
  const lines: Line[] = [];
  const until = now() + mostReadMillis;
  let page: string | undefined;
  do {
    const wanted = { from_date: firstDay, to_date: to, page_size: pageLines, page_token: page };
    const read = await ledger.listAccountLines(tenant, ledgerId, account, wanted);
    for (const { entry_id, entry_external_id, posting_date, side, amount, currency } of read.lines) {
      const credit = side === 'SIDE_CREDIT' ? BigInt(amount) : -BigInt(amount);
      lines.push({ entryId: entry_id, key: entry_external_id, date: posting_date, currency, credit });
    }
    page = read.next_page_token || undefined;
    if (page && !read.lines.length) throw new CallError(status.UNAVAILABLE, 'a page without lines');
    if (lines.length > mostLines) return tooLarge(`${named} has more than ${mostLines} lines at this date`);
    if (page && now() >= until) return tooLarge(`${named} took over ${mostReadMillis / 1000} seconds to read at this date`);
  } while (page);
  return lines;
}

async function pendingBalance(ledger: Reads, tenant: string, ledgerId: string, account: string, date: Day) {
  const { totals } = await ledger.getBalance(tenant, ledgerId, account, date);
  const held = totals.find((given) => given.currency === currency);
  return BigInt(held?.credits ?? 0) - BigInt(held?.debits ?? 0);
}

export async function taxAccountCheck(
  database: Database,
  ledger: Reads,
  tenant: string,
  date: Day,
): Promise<TaxAccountCheck | Refused> {
  const held = await books<Account>(database, tenant, date);
  if ('refused' in held) return held;
  const { ledgerId, chart, unsettled } = held;
  const account = chart.find(({ role }) => role === 'tax');
  if (!account) return refused(noRole('tax'));
  const waiting = chart.find(({ role }) => role === 'tax_pending');
  const lines = account.ledgerAccount ? await allLines(ledger, { tenant, ledgerId, account: account.ledgerAccount, to: date }) : [];
  if ('refused' in lines) return lines;
  const pendingHeld = waiting?.ledgerAccount
    ? await pendingBalance(ledger, tenant, ledgerId, waiting.ledgerAccount, date)
    : 0n;
  const stored = await database.withTenant(tenant, async (client) => {
    const entries = [...new Set(lines.map(({ entryId }) => entryId))];
    const posted = await client.query<Posted>(postedUpTo, [tenant, date, entries]);
    const returns = await client.query<Recorded>(returnsUpTo, [tenant, date]);
    const documents = waiting ? await unpaidTax(client, tenant, date) : [];
    const late = await lateRows(client, tenant, date);
    const deposits = waiting ? BigInt((await client.query<{ tax: string }>(taxOnDeposits, [tenant, date])).rows[0]!.tax) : 0n;
    const closed = await client.query<Omit<ClosedCredit, 'tax'> & { tax: string }>(closedUpTo, [tenant, date]);
    const unpaidSide =
      !!waiting && (!(await invoiceBasisAtTheStart(client, tenant)) || pendingHeld !== 0n || documents.length > 0 || deposits !== 0n);
    return {
      posted: posted.rows,
      returns: returns.rows,
      documents,
      late,
      closed: closed.rows.map(({ tax, ...credit }) => ({ ...credit, tax: BigInt(tax) })),
      unpaidSide,
      deposits,
    };
  });
  return buildTaxAccountCheck({
    date,
    account: { code: account.code, name: account.name },
    lines,
    posted: stored.posted,
    returns: stored.returns,
    late: stored.late,
      closed: stored.closed,
      pending: stored.unpaidSide ? { ledger: pendingHeld, documents: stored.documents, deposits: stored.deposits } : null,
    unsettled,
  });
}
