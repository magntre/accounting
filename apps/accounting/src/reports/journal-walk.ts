import type { AccountLine } from '../../../../libs/ledger/src/ledger.ts';
import type { TrialBalanceRow } from '../../../../libs/ledger/src/index.ts';
import type { Database } from '../database/database.ts';
import { earliest } from '../dates.ts';
import { books } from './reports.ts';
import { readRows, type ChartAccount, type Reads } from './trial-balance.ts';

export type JournalLine = AccountLine & { account_id: string };
export type Journal = { lines: JournalLine[]; unchanged: () => Promise<boolean> };

const last = '9999-12-31';
const pageSize = 1_000;
const attempts = 3;

const totalsOf = (rows: TrialBalanceRow[]) =>
  rows
    .filter(({ debits, credits }) => debits !== '0' || credits !== '0')
    .map(({ account_id, currency, debits, credits }) => `${account_id} ${currency} ${debits} ${credits}`)
    .sort()
    .join('\n');

function summed(lines: JournalLine[]): string {
  const sums = new Map<string, { account_id: string; currency: string; debits: bigint; credits: bigint }>();
  for (const { account_id, currency, side, amount } of lines) {
    const key = `${account_id} ${currency}`;
    const sum = sums.get(key) ?? { account_id, currency, debits: 0n, credits: 0n };
    sums.set(key, sum);
    sum[side === 'SIDE_DEBIT' ? 'debits' : 'credits'] += BigInt(amount);
  }
  const rows = [...sums.values()].map((sum) => ({ ...sum, external_id: '', debits: String(sum.debits), credits: String(sum.credits) }));
  return totalsOf(rows);
}

async function linesOf(ledger: Reads, tenant: string, ledgerId: string, account: string): Promise<JournalLine[]> {
  const lines: JournalLine[] = [];
  let page = '';
  do {
    const asked = { from_date: earliest, to_date: last, page_size: pageSize, page_token: page };
    const found = await ledger.listAccountLines(tenant, ledgerId, account, asked);
    for (const line of found.lines) lines.push({ ...line, account_id: account });
    page = found.next_page_token;
  } while (page);
  return lines;
}

export async function walkJournal(ledger: Reads, tenant: string, ledgerId: string, chart: ChartAccount[]): Promise<Journal> {
  const totals = () => readRows(ledger, { tenant, ledgerId, date: last, chart });
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const { rows } = await totals();
    const lines: JournalLine[] = [];
    for (const account of new Set(rows.map(({ account_id }) => account_id))) {
      for (const line of await linesOf(ledger, tenant, ledgerId, account)) lines.push(line);
    }
    if (totalsOf((await totals()).rows) !== totalsOf(rows)) continue;
    if (summed(lines) !== totalsOf(rows)) throw new Error('the lines the ledger listed do not add up to its balances');
    const unchanged = async () => totalsOf((await totals()).rows) === totalsOf(rows);
    return { lines, unchanged };
  }
  throw new Error('entries were added each time the journal was read: run the export again when nothing is being booked');
}

export async function ledgerJournal(database: Database, ledger: Reads, tenant: string): Promise<Journal> {
  const held = await books(database, tenant, last);
  if ('refused' in held) return { lines: [], unchanged: async () => true };
  return walkJournal(ledger, tenant, held.ledgerId, held.chart);
}
