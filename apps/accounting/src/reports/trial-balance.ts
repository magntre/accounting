import { status, type ServiceError } from '@grpc/grpc-js';
import type { TrialBalance, TrialBalanceAccount, TrialBalanceTotal } from '../../../../libs/api/src/routes.ts';
import type { TrialBalanceRow } from '../../../../libs/ledger/src/index.ts';
import type { LedgerCalls } from '../ledger.ts';
import { decimalsOf } from '../money.ts';

export type ChartAccount = { id: string; code: string; name: string; type: string; ledgerAccount: string | null };
export type Read = { rows: TrialBalanceRow[]; oneMoment: boolean; final: boolean; lockedThrough: string };

export type Reads = Pick<LedgerCalls, 'getBalance' | 'getTrialBalance' | 'listAccountLines'>;

const atOnce = 8;

export function tooManyRows(error: unknown): boolean {
  const { code, metadata } = error as ServiceError;
  return code === status.FAILED_PRECONDITION && metadata?.get('magntre-refusal')[0] === 'TOO_MANY_ROWS';
}

export async function readRows(
  ledger: Reads,
  { tenant, ledgerId, date, chart, byAccount = true }: { tenant: string; ledgerId: string; date: string; chart: ChartAccount[]; byAccount?: boolean },
): Promise<Read> {
  try {
    const { rows, final, locked_through } = await ledger.getTrialBalance(tenant, ledgerId, date);
    return { rows, oneMoment: true, final, lockedThrough: locked_through };
  } catch (error) {
    if (!byAccount || !tooManyRows(error)) throw error;
  }
  const opened = chart.filter(({ ledgerAccount }) => ledgerAccount);
  const rows: TrialBalanceRow[] = [];
  let final = opened.length > 0;
  const locks: string[] = [];
  for (let start = 0; start < opened.length; start += atOnce) {
    const batch = opened.slice(start, start + atOnce).map(async ({ id, ledgerAccount }) => {
      const balance = await ledger.getBalance(tenant, ledgerId, ledgerAccount!, date);
      final &&= balance.final;
      locks.push(balance.locked_through);
      return balance.totals.map((totals) => ({ ...totals, account_id: ledgerAccount!, external_id: `acc:acct/${id}` }));
    });
    rows.push(...(await Promise.all(batch)).flat());
  }
  return { rows, oneMoment: false, final, lockedThrough: locks.sort()[0] ?? '' };
}

export const compare = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);

export function buildTrialBalance(
  chart: ChartAccount[],
  read: Read,
  { date, currency }: { date: string; currency: string },
): Omit<TrialBalance, 'unsettled' | 'closedThrough'> {
  const byLedgerAccount = new Map(chart.flatMap((account) => (account.ledgerAccount ? [[account.ledgerAccount, account]] : [])));
  const byKey = new Map(chart.map((account) => [`acc:acct/${account.id}`, account]));
  const sums = new Map<string, { debits: bigint; credits: bigint }>();
  const accounts: TrialBalanceAccount[] = read.rows.map((row) => {
    const account = byLedgerAccount.get(row.account_id) ?? byKey.get(row.external_id);
    const net = BigInt(row.debits) - BigInt(row.credits);
    const total = sums.get(row.currency) ?? { debits: 0n, credits: 0n };
    sums.set(row.currency, total);
    if (net < 0n) total.credits -= net;
    else total.debits += net;
    const money = (amount: bigint) => ({ amount: String(amount), currency: row.currency });
    return {
      code: account?.code ?? null,
      name: account?.name ?? null,
      type: account?.type ?? null,
      ledgerKey: row.external_id,
      currency: row.currency,
      decimals: decimalsOf(row.currency) ?? null,
      debit: net < 0n ? null : money(net),
      credit: net < 0n ? money(-net) : null,
    };
  });
  accounts.sort(
    (left, right) =>
      Number(left.code === null) - Number(right.code === null) ||
      compare(left.code ?? left.ledgerKey, right.code ?? right.ledgerKey) ||
      compare(left.currency, right.currency),
  );
  const { oneMoment, final, lockedThrough } = read;
  const totals: TrialBalanceTotal[] = [...sums]
    .sort(([left], [right]) => compare(left, right))
    .map(([code, { debits, credits }]) => ({
      currency: code,
      decimals: decimalsOf(code) ?? null,
      debits: { amount: String(debits), currency: code },
      credits: { amount: String(credits), currency: code },
      balanced: oneMoment ? debits === credits : null,
      home: code === currency,
    }));
  return { date, currency, oneMoment, final, lockedThrough, accounts, totals };
}

export type Range = { from: string; to: string };

export function dayBefore(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

const amounts = ({ rows }: Read) =>
  rows.map((row) => `${row.account_id} ${row.currency} ${row.debits} ${row.credits}`).sort().join();

export async function readRange(read: (date: string) => Promise<Read>, { from, to }: Range, between: string[] = []) {
  const readBetween = async () => {
    const points: Read[] = [];
    for (const date of between) points.push(await read(date));
    return points;
  };
  let start = await read(dayBefore(from));
  let points = await readBetween();
  let end = await read(to);
  let changed = false;
  for (let again = 0; again < 2 && !(start.final && start.oneMoment); again += 1) {
    const now = await read(dayBefore(from));
    changed = amounts(now) !== amounts(start);
    start = now;
    if (!changed) break;
    points = await readBetween();
    end = await read(to);
  }
  return { start, points, end, changed };
}
