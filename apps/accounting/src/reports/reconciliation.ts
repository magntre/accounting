import type { PoolClient } from 'pg';
import type { BankReconciliation, ReconciliationCause, ReconciliationItem, ReconciliationWhy, Unsettled } from '../../../../libs/api/src/routes.ts';
import { current, listed } from '../bank/views.ts';
import type { Day } from '../countries/tax.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { today } from '../dates.ts';
import { decimalsOf } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import { allLines, type Line } from '../tax/account-check.ts';
import { openedOn } from './owed.ts';
import { linesUpTo, markOf, type Mark, type Read } from './reconciled.ts';
import { books } from './reports.ts';
import type { ChartAccount, Reads } from './trial-balance.ts';

export type BankLine = {
  id: string;
  date: Day;
  amount: bigint;
  description: string;
  excluded: boolean;
  held: boolean;
  posting: { id: string; state: string; date: Day } | null;
};

export type BankPosting = { id: string; entryId: string; opening: boolean; reverses: string | null; description: string | null };

export type Reconciled = {
  date: Day;
  account: BankReconciliation['account'];
  currency: string;
  entries: Line[];
  postings: BankPosting[];
  lines: BankLine[];
  statement: { amount: bigint; from: 'typed' } | { amount: bigint; from: 'feed'; at: string } | null;
  opened: Day | null;
  unsettled: Unsettled;
  closedThrough: Day | null;
  mark: Mark | null;
};

const order: ReconciliationWhy[] = ['uncoded', 'held', 'left_out', 'waiting', 'refused', 'entry_later', 'line_later', 'no_line', 'differs'];

type Entry = { entryId: string; date: Day; net: bigint; posting?: BankPosting };

type Found = { why: ReconciliationWhy; date: Day; otherDate: Day | null; description: string; effect: bigint; lineId: string | null; entryId: string | null };

function entriesOf(rows: Line[], postings: BankPosting[], currency: string): Entry[] {
  const posted = new Map(postings.map((posting) => [posting.entryId, posting]));
  const entries = new Map<string, Entry>();
  for (const { entryId, date, credit, currency: held } of rows) {
    if (held !== currency) continue;
    const entry = entries.get(entryId) ?? { entryId, date, net: 0n, posting: posted.get(entryId) };
    entry.net -= credit;
    entries.set(entryId, entry);
  }
  return [...entries.values()];
}

function unpaired(line: BankLine, entryOf: Map<string, Entry>, date: Day): ReconciliationWhy | null {
  if (line.excluded) return 'left_out';
  if (!line.posting) return line.held ? 'held' : 'uncoded';
  if (entryOf.has(line.posting.id)) return null;
  if (line.posting.state === 'refused' || line.posting.state === 'conflicted') return 'refused';
  return line.posting.date > date ? 'entry_later' : 'waiting';
}

function found(date: Day, entries: Entry[], lines: BankLine[]): Found[] {
  const entryOf = new Map(entries.flatMap((entry) => (entry.posting ? [[entry.posting.id, entry] as const] : [])));
  const matched = Map.groupBy(lines.filter((line) => line.posting && !line.excluded), (line) => line.posting!.id);
  const items: Found[] = [];
  for (const line of lines) {
    const why = line.date <= date ? unpaired(line, entryOf, date) : null;
    if (why) {
      const otherDate = why === 'entry_later' ? line.posting!.date : null;
      items.push({ why, date: line.date, otherDate, description: line.description, effect: line.amount, lineId: line.id, entryId: null });
    }
  }
  const free = (id: string) => entryOf.has(id) && !matched.has(id);
  const undone = new Set(entries.flatMap(({ posting }) => (posting?.reverses && free(posting.id) && free(posting.reverses) ? [posting.id, posting.reverses] : [])));
  for (const { entryId, date: entered, net, posting } of entries) {
    if (posting && (posting.opening || undone.has(posting.id))) continue;
    const its = (posting && matched.get(posting.id)) || [];
    const description = posting?.description ?? its[0]?.description ?? '';
    if (!its.length) {
      items.push({ why: 'no_line', date: entered, otherDate: null, description, effect: -net, lineId: null, entryId });
      continue;
    }
    for (const line of its.filter((one) => one.date > date)) {
      items.push({ why: 'line_later', date: entered, otherDate: line.date, description: line.description, effect: -line.amount, lineId: line.id, entryId });
    }
    const residue = net - its.reduce((sum, line) => sum + line.amount, 0n);
    if (residue) items.push({ why: 'differs', date: entered, otherDate: null, description, effect: -residue, lineId: its[0]!.id, entryId });
  }
  return items;
}

function marked({ mark, lines, currency }: Reconciled, entries: Entry[]): BankReconciliation['reconciled'] {
  if (!mark) return null;
  const money = (amount: bigint | string) => ({ amount: String(amount), currency });
  const upTo = entries.filter((entry) => entry.date <= mark.date);
  const books = upTo.reduce((sum, { net }) => sum + net, 0n);
  const entered = books !== BigInt(mark.books) || upTo.length !== mark.entries;
  const relined = linesUpTo(lines, mark.date) !== mark.lines;
  return {
    id: mark.id,
    date: mark.date,
    statement: money(mark.statement),
    books: money(mark.books),
    by: mark.by,
    at: mark.at.toISOString(),
    changed: entered || relined ? { books: entered ? money(books) : null, lines: relined } : null,
  };
}

export function buildReconciliation(read: Reconciled): Read {
  const { date, account, currency, statement, opened, unsettled, closedThrough } = read;
  const money = (amount: bigint) => ({ amount: String(amount), currency });
  const entries = entriesOf(read.entries, read.postings, currency);
  const held = entries.reduce((sum, { net }) => sum + net, 0n);
  const items = found(date, entries, read.lines);
  const opening = entries.filter(({ posting }) => posting?.opening).reduce((sum, { net }) => sum + net, 0n);
  const difference = statement && statement.amount - held;
  const unexplained = difference === null ? null : difference - items.reduce((sum, { effect }) => sum + effect, 0n);
  const causes: ReconciliationCause[] = unexplained
    ? [opened ? 'opening' : 'no_opening', 'missing_lines', ...(items.some(({ why }) => why === 'left_out') ? (['left_out'] as const) : [])]
    : [];
  const shown = ({ date, otherDate, description, effect, lineId, entryId }: Found): ReconciliationItem =>
    ({ date, otherDate, description, amount: money(effect), lineId, entryId });
  return {
    reconciled: marked(read, entries),
    entryCount: entries.length,
    linesMark: () => linesUpTo(read.lines, date),
    date,
    account,
    currency,
    decimals: decimalsOf(currency) ?? null,
    books: money(held),
    statement: statement && { ...statement, amount: money(statement.amount) },
    difference: difference === null ? null : money(difference),
    groups: order.flatMap((why) => {
      const ofWhy = items.filter((item) => item.why === why).sort((a, b) => a.date.localeCompare(b.date));
      const total = ofWhy.reduce((sum, { effect }) => sum + effect, 0n);
      return ofWhy.length ? [{ why, total: money(total), items: ofWhy.map(shown) }] : [];
    }),
    unexplained: unexplained === null ? null : money(unexplained),
    causes,
    opening: opened ? { date: opened, amount: money(opening) } : null,
    newestLine: read.lines.filter((line) => line.date <= date).reduce<Day | null>((newest, line) => (newest && newest > line.date ? newest : line.date), null),
    unsettled,
    closedThrough,
  };
}

type Held = { id: string; code: string; label: string; currency: string; account: string; timeZone: string; balance: string | null; at: Date | null };

const heldAccount = `SELECT x.id, a.code, x.label, x.currency, x.account_id AS account, b.time_zone AS "timeZone",
    f.balance::text AS balance, f.balance_at AS at
  FROM bank_accounts x
  JOIN books b ON b.tenant_id = x.tenant_id
  JOIN accounts a ON a.tenant_id = x.tenant_id AND a.id = x.account_id
  LEFT JOIN bank_feeds f ON f.tenant_id = x.tenant_id AND f.bank_account_id = x.id
  WHERE x.tenant_id = $1 AND x.id = $2`;

export const mostBankLines = 100_000;

const linesOf = `SELECT l.id, v.line_date::text AS date, v.amount::text AS amount, v.description,
    l.excluded_reason IS NOT NULL AS excluded, l.held, p.id AS "postingId", p.state, p.posting_date::text AS posted
  FROM ${listed} LEFT JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
  WHERE v.tenant_id = $1 AND v.bank_account_id = $2 AND ${current} AND l.removed_at IS NULL AND l.gone_at IS NULL
    AND v.line_date >= b.first_date AND (v.line_date <= $3 OR p.posting_date <= $3)
  ORDER BY v.line_date, l.created_at, coalesce(l.position, l.file_row, 0), l.id
  LIMIT ${mostBankLines + 1}`;

const postingsOf = `SELECT p.id, p.entry_id AS "entryId", coalesce(o.kind, p.kind) = 'opening' AS opening,
    p.reverses_posting_id AS reverses,
    coalesce(j.reason, (SELECT v.description FROM bank_matches m
      JOIN bank_lines l ON l.tenant_id = m.tenant_id AND l.id = m.line_id AND l.gone_at IS NOT NULL
      JOIN bank_line_versions v ON v.tenant_id = m.tenant_id AND v.line_id = m.line_id AND v.number = m.line_version
      WHERE m.tenant_id = p.tenant_id AND m.posting_id = coalesce(p.reverses_posting_id, p.id) AND v.bank_account_id = $3
      LIMIT 1)) AS description
  FROM postings p
  LEFT JOIN postings o ON o.tenant_id = p.tenant_id AND o.id = p.reverses_posting_id
  LEFT JOIN journals j ON j.tenant_id = p.tenant_id AND j.posting_id = coalesce(p.reverses_posting_id, p.id)
  WHERE p.tenant_id = $1 AND p.entry_id = ANY($2)`;

type StoredLine = Omit<BankLine, 'amount' | 'posting'> & { amount: string; postingId: string | null; state: string; posted: Day };

async function linesRead(client: PoolClient, tenant: string, account: string, date: Day): Promise<BankLine[]> {
  const { rows } = await client.query<StoredLine>(linesOf, [tenant, account, date]);
  return rows.map(({ amount, postingId, state, posted, ...line }) =>
    ({ ...line, amount: BigInt(amount), posting: postingId ? { id: postingId, state, date: posted } : null }));
}

function statementOf({ balance, at, timeZone }: Held, date: Day, typed: bigint | undefined): Reconciled['statement'] {
  if (typed !== undefined) return { amount: typed, from: 'typed' };
  if (balance === null || !at || today(timeZone, at) !== date) return null;
  return { amount: BigInt(balance), from: 'feed', at: at.toISOString() };
}

export async function bankReconciliation(
  database: Database,
  ledger: Reads,
  tenant: string,
  { account, date, statement }: { account: string; date: Day; statement: bigint | undefined },
): Promise<Read | Refused> {
  const held = await books<ChartAccount>(database, tenant, date);
  if ('refused' in held) return held;
  const unknown = refused({ code: 'no_account', message: 'there is no such bank account' });
  if (!isUuid(account)) return unknown;
  const { ledgerId, chart, unsettled, closedThrough } = held;
  const { bank, opened } = await database.withTenant(tenant, async (client) => ({
    bank: (await client.query<Held>(heldAccount, [tenant, account])).rows.at(0),
    opened: (await client.query<{ date: Day }>(openedOn, [tenant])).rows.at(0)?.date ?? null,
  }));
  if (!bank) return unknown;
  if (opened && date < opened) return refused({ code: 'before_opening', message: `the books start on ${opened}` });
  const ledgerAccount = chart.find(({ id }) => id === bank.account)?.ledgerAccount;
  const entries = ledgerAccount ? await allLines(ledger, { tenant, ledgerId, account: ledgerAccount, to: date, named: 'the bank account' }) : [];
  if ('refused' in entries) return entries;
  const stored = await database.withTenant(tenant, async (client) => ({
    mark: await markOf(client, tenant, account, date),
    lines: await linesRead(client, tenant, account, date),
    postings: (await client.query<BankPosting>(postingsOf, [tenant, [...new Set(entries.map(({ entryId }) => entryId))], account])).rows,
  }));
  if (stored.lines.length > mostBankLines) return refused({ code: 'too_large', message: `more than ${mostBankLines} bank lines at this date` });
  return buildReconciliation({
    date,
    account: { id: bank.id, code: bank.code, label: bank.label },
    currency: bank.currency,
    entries,
    ...stored,
    statement: statementOf(bank, date, statement),
    opened,
    unsettled,
    closedThrough,
  });
}
