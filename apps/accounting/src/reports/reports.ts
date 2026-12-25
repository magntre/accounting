import type { AccountLinesPage, TrialBalance, Unsettled } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';
import { decimalsOf } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import { buildTrialBalance, readRows, type ChartAccount, type Reads } from './trial-balance.ts';

const listed = 100;
export const pageLines = 200;

type Books = { ledgerId: string; currency: string; chart: ChartAccount[]; unsettled: Unsettled };

async function books(database: Database, tenant: string, to: string): Promise<Books | Refused> {
  const found = await database.withTenant(tenant, async (client) => {
    const held = await client.query<{ ledgerId: string; currency: string }>(
      'SELECT ledger_id AS "ledgerId", home_currency AS currency FROM books WHERE tenant_id = $1',
      [tenant],
    );
    if (!held.rows.length) return undefined;
    const chart = await client.query<ChartAccount>(
      'SELECT id, code, name, type, ledger_account_id AS "ledgerAccount" FROM accounts WHERE tenant_id = $1',
      [tenant],
    );
    const waiting = await client.query<Unsettled['postings'][number] & { count: number }>(
      `SELECT external_id AS key, posting_date::text AS date, state, refusal, count(*) OVER ()::int AS count
       FROM postings p WHERE tenant_id = $1 AND state <> 'booked' AND posting_date <= $2
         AND NOT EXISTS (SELECT FROM postings r WHERE r.tenant_id = p.tenant_id AND r.external_id = p.external_id
           AND r.created_at > p.created_at)
         AND NOT EXISTS (SELECT FROM bank_matches m
           JOIN bank_matches later ON later.tenant_id = m.tenant_id AND later.line_id = m.line_id
             AND later.created_at > m.created_at
           WHERE m.tenant_id = p.tenant_id AND m.posting_id = p.id)
       ORDER BY posting_date, external_id, created_at LIMIT $3`,
      [tenant, to, listed],
    );
    const count = waiting.rows[0]?.count ?? 0;
    const postings = waiting.rows.map(({ key, date, state, refusal }) => ({ key, date, state, refusal }));
    return { ...held.rows[0], chart: chart.rows, unsettled: { count, postings } };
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
  const { ledgerId, currency, chart, unsettled } = held;
  const read = await readRows(ledger, { tenant, ledgerId, date, chart });
  return { ...buildTrialBalance(chart, read, { date, currency }), unsettled };
}

export type LinesAsked = { code: string; from: string; to: string; page?: string; size?: number };

export async function accountLines(
  database: Database,
  ledger: Reads,
  tenant: string,
  { code, from, to, page, size = pageLines }: LinesAsked,
): Promise<AccountLinesPage | Refused> {
  const held = await books(database, tenant, to);
  if ('refused' in held) return held;
  const account = held.chart.find((given) => given.code === code);
  if (!account) return refused({ code: 'no_account', message: 'there is no account with this code' });
  const view = { account: { code, name: account.name, type: account.type }, from, to, unsettled: held.unsettled };
  if (!account.ledgerAccount) return { ...view, lines: [], next: null, final: false, lockedThrough: '' };
  const read = await ledger.listAccountLines(tenant, held.ledgerId, account.ledgerAccount, {
    from_date: from,
    to_date: to,
    page_size: size,
    page_token: page,
  });
  const entries = [...new Set(read.lines.map(({ entry_id }) => entry_id))];
  const kinds = await database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ entryId: string; kind: string }>(
      `SELECT entry_id AS "entryId", kind FROM postings
       WHERE tenant_id = $1 AND state = 'booked' AND entry_id = ANY($2)`,
      [tenant, entries],
    );
    return new Map(rows.map(({ entryId, kind }) => [entryId, kind]));
  });
  const lines = read.lines.map((line) => {
    const money = { amount: line.amount, currency: line.currency };
    return {
      date: line.posting_date,
      entryId: line.entry_id,
      key: line.entry_external_id,
      kind: kinds.get(line.entry_id) ?? null,
      decimals: decimalsOf(line.currency) ?? null,
      debit: line.side === 'SIDE_DEBIT' ? money : null,
      credit: line.side === 'SIDE_CREDIT' ? money : null,
    };
  });
  return { ...view, lines, next: read.next_page_token || null, final: read.final, lockedThrough: read.locked_through };
}
