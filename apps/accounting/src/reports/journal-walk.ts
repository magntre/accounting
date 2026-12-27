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
export const pageLimit = 2_000;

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

const endless = (gave: string, account: string, ledgerId: string) =>
  new Error(`the ledger gave ${gave} for account ${account} of ledger ${ledgerId}: the journal was not read`);

export type Kept = <Text extends string>(text: Text) => Text;

export function keeper(): Kept {
  const held = new Map<string, string>();
  return <Text extends string>(text: Text): Text => {
    const found = held.get(text) as Text | undefined;
    if (found !== undefined) return found;
    held.set(text, text);
    return text;
  };
}

async function linesOf(ledger: Reads, tenant: string, ledgerId: string, account: string, kept: Kept): Promise<JournalLine[]> {
  const lines: JournalLine[] = [];
  let page = '';
  for (let pages = 0; pages < pageLimit; pages += 1) {
    const asked = { from_date: earliest, to_date: last, page_size: pageSize, page_token: page };
    const found = await ledger.listAccountLines(tenant, ledgerId, account, asked);
    for (const { entry_id, entry_external_id, posting_date, side, amount, currency } of found.lines) {
      lines.push({
        entry_id: kept(entry_id),
        entry_external_id: kept(entry_external_id),
        posting_date: kept(posting_date),
        side: kept(side),
        amount: kept(amount),
        currency: kept(currency),
        account_id: account,
      });
    }
    if (!found.next_page_token) return lines;
    if (found.next_page_token === page) throw endless('the same page again', account, ledgerId);
    page = found.next_page_token;
  }
  throw endless(`a next page ${pageLimit} times`, account, ledgerId);
}

export async function walkJournal(ledger: Reads, tenant: string, ledgerId: string, chart: ChartAccount[]): Promise<Journal> {
  const totals = () => readRows(ledger, { tenant, ledgerId, date: last, chart });
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const { rows } = await totals();
    const lines: JournalLine[] = [];
    const kept = keeper();
    for (const account of new Set(rows.map(({ account_id }) => account_id))) {
      for (const line of await linesOf(ledger, tenant, ledgerId, account, kept)) lines.push(line);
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
