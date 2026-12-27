import { status, type ServiceError } from '@grpc/grpc-js';
import type { AccountLine, AccountLinesPage, TrialBalance, Unsettled } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';
import { latestClose } from '../books/closes.ts';
import { decimalsOf } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import { accountsWithLines } from './lines.ts';
import { buildTrialBalance, readRange, readRows, type ChartAccount, type Read, type Reads } from './trial-balance.ts';

const listed = 100;
export const pageLines = 200;
const summingLimit = 5_000;

type Books<Account> = { ledgerId: string; currency: string; chart: Account[]; unsettled: Unsettled; closedThrough: string | null };

export const unsettledTo = `FROM postings p WHERE p.tenant_id = $1 AND p.state <> 'booked' AND p.posting_date <= $2
  AND NOT EXISTS (SELECT FROM postings r WHERE r.tenant_id = p.tenant_id AND r.external_id = p.external_id
    AND r.created_at > p.created_at)
  AND NOT EXISTS (SELECT FROM bank_matches m
    JOIN bank_matches later ON later.tenant_id = m.tenant_id AND later.line_id = m.line_id
      AND later.created_at > m.created_at
    WHERE m.tenant_id = p.tenant_id AND m.posting_id = p.id)`;

export async function books<Account extends ChartAccount>(
  database: Database,
  tenant: string,
  to: string,
): Promise<Books<Account> | Refused> {
  const found = await database.withTenant(tenant, async (client) => {
    const held = await client.query<{ ledgerId: string; currency: string; closed: string | null }>(
      `SELECT ledger_id AS "ledgerId", home_currency AS currency, (${latestClose}) AS closed FROM books WHERE tenant_id = $1`,
      [tenant],
    );
    if (!held.rows.length) return undefined;
    const chart = await client.query<Account>(accountsWithLines, [tenant]);
    const waiting = await client.query<Unsettled['postings'][number] & { count: number }>(
      `SELECT external_id AS key, posting_date::text AS date, state, refusal, count(*) OVER ()::int AS count
       ${unsettledTo}
       ORDER BY posting_date, external_id, created_at LIMIT $3`,
      [tenant, to, listed],
    );
    const count = waiting.rows[0]?.count ?? 0;
    const postings = waiting.rows.map(({ key, date, state, refusal }) => ({ key, date, state, refusal }));
    const { ledgerId, currency, closed } = held.rows[0]!;
    const closedThrough = closed && to <= closed ? closed : null;
    return { ledgerId, currency, chart: chart.rows, unsettled: { count, postings }, closedThrough };
  });
  return found ?? refused({ code: 'no_books', message: 'the books are not set up' });
}

export async function trialBalance(
  database: Database,
  ledger: Reads,
  tenant: string,
  date: string,
): Promise<TrialBalance | Refused> {
  const held = await books(database, tenant, date);
  if ('refused' in held) return held;
  const { ledgerId, currency, chart, unsettled, closedThrough } = held;
  const read = await readRows(ledger, { tenant, ledgerId, date, chart });
  return { ...buildTrialBalance(chart, read, { date, currency }), unsettled, closedThrough };
}

type Posted = { entryId: string; kind: string } & Pick<AccountLine, 'description' | 'bankLineId' | 'contact' | 'note' | 'documents'>;

const postedEntries = `SELECT p.entry_id AS "entryId", p.kind, m.line_id AS "bankLineId", coalesce(v.description, j.reason) AS description, m.note,
    m.contact_name AS contact,
    coalesce((SELECT json_agg(json_build_object('id', d.id, 'kind', d.kind, 'number', d.number, 'party', d.party)
        ORDER BY a.position)
      FROM allocations a JOIN documents d ON d.tenant_id = a.tenant_id AND d.id = a.document_id
      WHERE a.tenant_id = m.tenant_id AND a.match_id = m.id),
      (SELECT json_agg(json_build_object('id', d.id, 'kind', d.kind, 'number', d.number, 'party', d.party))
       FROM credit_notes n JOIN documents d ON d.tenant_id = n.tenant_id AND d.id = n.document_id
       WHERE n.tenant_id = p.tenant_id AND n.posting_id = coalesce(p.reverses_posting_id, p.id)), '[]') AS documents
  FROM postings p
  LEFT JOIN bank_matches m ON m.tenant_id = p.tenant_id AND m.posting_id = coalesce(p.reverses_posting_id, p.id) AND m.leg = 1
  LEFT JOIN bank_line_versions v ON v.tenant_id = m.tenant_id AND v.line_id = m.line_id AND v.number = m.line_version
  LEFT JOIN journals j ON j.tenant_id = p.tenant_id AND j.posting_id = coalesce(p.reverses_posting_id, p.id)
  WHERE p.tenant_id = $1 AND p.state = 'booked' AND p.entry_id = ANY($2)`;

export async function postedByEntry(database: Database, tenant: string, lines: { entry_id: string }[]) {
  const entries = [...new Set(lines.map(({ entry_id }) => entry_id))];
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<Posted>(postedEntries, [tenant, entries]);
    return new Map(rows.map((posted) => [posted.entryId, posted]));
  });
}

const balances = ({ rows }: Read) =>
  rows.map((row) => {
    const net = BigInt(row.debits) - BigInt(row.credits);
    const money = { amount: String(net < 0n ? -net : net), currency: row.currency };
    const sides = { debit: net < 0n ? null : money, credit: net < 0n ? money : null };
    return { currency: row.currency, decimals: decimalsOf(row.currency) ?? null, ...sides };
  });

function within<T>(milliseconds: number, work: Promise<T>): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => (timer = setTimeout(resolve, milliseconds, null)));
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

function unsummed(error: unknown): null {
  const { code } = error as ServiceError;
  if (code === status.UNAVAILABLE || code === status.DEADLINE_EXCEEDED) return null;
  throw error;
}

export type LinesAsked = { code: string; from: string; to: string; page?: string; size?: number; linesOnly?: boolean };

export async function accountLines(
  database: Database,
  ledger: Reads,
  tenant: string,
  { code, from, to, page, size = pageLines, linesOnly = false }: LinesAsked,
): Promise<AccountLinesPage | Refused> {
  const held = await books(database, tenant, to);
  if ('refused' in held) return held;
  const { ledgerId } = held;
  const account = held.chart.find((given) => given.code === code);
  if (!account) return refused({ code: 'no_account', message: 'there is no account with this code' });
  const view = { account: { code, name: account.name, type: account.type }, from, to, unsettled: held.unsettled, closedThrough: held.closedThrough };
  const { ledgerAccount } = account;
  if (!ledgerAccount) {
    const nothing = { balanceBefore: [], balanceAtEnd: [], changedWhileReading: false };
    return { ...view, ...nothing, lines: [], next: null, final: false, lockedThrough: '' };
  }
  let spent = false;
  const balance = async (date: string): Promise<Read> => {
    if (spent) throw Object.assign(new Error('no time left to sum'), { code: status.DEADLINE_EXCEEDED });
    const { totals, final, locked_through } = await ledger.getBalance(tenant, ledgerId, ledgerAccount, date);
    const rows = totals.map((total) => ({ ...total, account_id: ledgerAccount, external_id: '' }));
    return { rows, oneMoment: true, final, lockedThrough: locked_through };
  };
  const sum = () => within(summingLimit, readRange(balance, { from, to }).catch(unsummed)).finally(() => (spent = true));
  const [summed, read] = await Promise.all([
    linesOnly || page ? null : sum(),
    ledger.listAccountLines(tenant, ledgerId, ledgerAccount, { from_date: from, to_date: to, page_size: size, page_token: page }),
  ]);
  const ours = await postedByEntry(database, tenant, read.lines);
  const lines = read.lines.map((line) => {
    const money = { amount: line.amount, currency: line.currency };
    const posted = ours.get(line.entry_id);
    return {
      date: line.posting_date,
      entryId: line.entry_id,
      key: line.entry_external_id,
      kind: posted?.kind ?? null,
      description: posted?.description ?? null,
      bankLineId: posted?.bankLineId ?? null,
      contact: posted?.contact ?? null,
      note: posted?.note ?? null,
      documents: posted?.documents ?? [],
      decimals: decimalsOf(line.currency) ?? null,
      debit: line.side === 'SIDE_DEBIT' ? money : null,
      credit: line.side === 'SIDE_CREDIT' ? money : null,
    };
  });
  return {
    ...view,
    balanceBefore: summed && balances(summed.start),
    balanceAtEnd: summed && balances(summed.end),
    changedWhileReading: summed?.changed ?? false,
    lines,
    next: read.next_page_token || null,
    final: read.final,
    lockedThrough: read.locked_through,
  };
}
