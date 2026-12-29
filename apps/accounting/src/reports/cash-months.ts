import type { CashMonths, CashRow } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';
import { today } from '../dates.ts';
import { decimalsOf } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import { readGeneralLedger } from './general-ledger.ts';
import { importedWithin } from './party-totals.ts';
import { currentPeriod, held as profitBooks, monthsOf, timeZoneOf } from './profit-and-loss.ts';
import { books } from './reports.ts';
import { compare, dayBefore, type ChartAccount, type Range, type Read, type Reads } from './trial-balance.ts';

export type CashLine = {
  account: string;
  date: string;
  entryId: string;
  side: 'SIDE_DEBIT' | 'SIDE_CREDIT' | 'SIDE_UNSPECIFIED';
  amount: string;
  currency: string;
};

type Figures = Pick<CashMonths, 'accounts' | 'start' | 'opened' | 'moneyIn' | 'moneyOut' | 'end' | 'unconverted'>;

const sum = (amounts: bigint[]) => amounts.reduce((total, amount) => total + amount, 0n);

function cashIn(rows: Read['rows'], currency: string): bigint {
  return sum(rows.filter((row) => row.currency === currency).map((row) => BigInt(row.debits) - BigInt(row.credits)));
}

export function buildCashMonths(
  lines: CashLine[],
  chart: ChartAccount[],
  cash: ReadonlySet<string>,
  openings: ReadonlySet<string>,
  before: Pick<Read, 'rows'>,
  currency: string,
  months: Range[],
): Figures {
  const byId = new Map(chart.map((account) => [account.id, account]));
  const accounts = chart.filter(({ id }) => cash.has(id));
  const cashInLedger = new Set(accounts.map(({ ledgerAccount }) => ledgerAccount));
  const held = before.rows.filter((row) => cashInLedger.has(row.account_id));
  const unconverted = new Set(held.filter((row) => row.currency !== currency && row.debits !== row.credits).map((row) => row.currency));
  let balance = cashIn(held, currency);
  const touching = new Set<string>();
  for (const { account, entryId, currency: held } of lines) {
    if (!cash.has(account)) continue;
    if (held === currency) touching.add(entryId);
    else unconverted.add(held);
  }
  const none = () => months.map(() => 0n);
  const opened = none();
  const rows = new Map<string, bigint[]>();
  for (const { account, date, entryId, side, amount, currency: held } of lines) {
    if (held !== currency || !touching.has(entryId)) continue;
    const month = months.findIndex(({ to }) => date <= to);
    const debit = side === 'SIDE_DEBIT' ? BigInt(amount) : -BigInt(amount);
    if (openings.has(entryId)) {
      if (cash.has(account)) opened[month]! += debit;
    } else if (!cash.has(account)) {
      const row = rows.get(account) ?? none();
      row[month]! -= debit;
      rows.set(account, row);
    }
  }
  const money = (amount: bigint) => ({ amount: String(amount), currency });
  const moved = [...rows]
    .filter(([, amounts]) => amounts.some(Boolean))
    .map(([id, amounts]) => ({ account: byId.get(id)!, amounts, total: sum(amounts) }));
  const side = (direction: 1n | -1n) => {
    const found = moved
      .filter(({ total }) => (total < 0n) === (direction < 0n))
      .map((row) => ({ ...row, amounts: row.amounts.map((amount) => direction * amount), total: direction * row.total }))
      .sort((a, b) => (a.total < b.total ? 1 : a.total > b.total ? -1 : compare(a.account.code, b.account.code)));
    const column = (month: number) => sum(found.map(({ amounts }) => amounts[month]!));
    return {
      rows: found.map(({ account: { code, name }, amounts, total }): CashRow =>
        ({ code, name, months: amounts.map(money), total: money(total) })),
      total: { months: months.map((_, month) => money(column(month))), total: money(sum(found.map(({ total }) => total))) },
    };
  };
  const start: bigint[] = [];
  const end: bigint[] = [];
  months.forEach((_, month) => {
    start.push(balance);
    balance += opened[month]! + sum(moved.map(({ amounts }) => amounts[month]!));
    end.push(balance);
  });
  return {
    accounts: accounts.map(({ code, name }) => ({ code, name })),
    start: start.map(money),
    opened: opened.map(money),
    moneyIn: side(1n),
    moneyOut: side(-1n),
    end: end.map(money),
    unconverted: [...unconverted].sort(),
  };
}

const cashAccounts = 'SELECT account_id AS id FROM bank_accounts WHERE tenant_id = $1';

export const openingEntries = `SELECT p.entry_id AS id FROM postings p
  LEFT JOIN postings o ON o.tenant_id = p.tenant_id AND o.id = p.reverses_posting_id
  WHERE p.tenant_id = $1 AND p.entry_id = ANY($2) AND coalesce(o.kind, p.kind) = 'opening'`;

async function balancesOn(ledger: Reads, tenant: string, ledgerId: string, accounts: ChartAccount[], date: string) {
  const found = await Promise.all(accounts.flatMap(({ ledgerAccount }) => (ledgerAccount ? [ledgerAccount] : [])).map(async (account) => {
    const { totals, final } = await ledger.getBalance(tenant, ledgerId, account, date);
    return { final, rows: totals.map((total) => ({ ...total, account_id: account, external_id: '' })) };
  }));
  return { rows: found.flatMap(({ rows }) => rows), final: found.every(({ final }) => final) };
}

export async function cashMonths(
  database: Database,
  ledger: Reads,
  tenant: string,
  { range, now, abandoned }: { range: Range | null; now: Date; abandoned?: () => boolean },
): Promise<CashMonths | Refused> {
  const base = await profitBooks(database, tenant);
  if ('refused' in base) return base;
  const period = range ?? currentPeriod(today(await timeZoneOf(database, tenant), now), base.opening, base.history);
  if ('refused' in period) return period;
  const { from, to } = period;
  if (base.opening && to < base.opening.date) {
    return refused({ code: 'before_opening', message: `the books start on ${base.opening.date}` });
  }
  const months = monthsOf(period);
  if ('refused' in months) return months;
  const found = await books(database, tenant, to);
  if ('refused' in found) return found;
  const { ledgerId, currency, chart, unsettled, closedThrough } = found;
  const { imported, cash } = await database.withTenant(tenant, async (client) => ({
    imported: (await client.query(importedWithin, [tenant, from, to])).rowCount,
    cash: new Set((await client.query<{ id: string }>(cashAccounts, [tenant])).rows.map(({ id }) => id)),
  }));
  if (imported) {
    return refused({ code: 'imported_year', message: 'an imported year has no entries to follow the money by' });
  }
  const banked = chart.filter(({ id }) => cash.has(id));
  const before = await balancesOn(ledger, tenant, ledgerId, banked, dayBefore(from));
  const read = await readGeneralLedger(ledger, tenant, ledgerId, chart, { from, to, abandoned });
  if ('refused' in read) return read;
  const after = await balancesOn(ledger, tenant, ledgerId, banked, to);
  const lines = read.read.map(({ account, line }) => ({
    account: account.id,
    date: line.posting_date,
    entryId: line.entry_id,
    side: line.side,
    amount: line.amount,
    currency: line.currency,
  }));
  const moving = [...new Set(lines.filter(({ account }) => cash.has(account)).map(({ entryId }) => entryId))];
  const openings = await database.withTenant(tenant, async (client) =>
    new Set((await client.query<{ id: string }>(openingEntries, [tenant, moving])).rows.map(({ id }) => id)));
  const figures = buildCashMonths(lines, chart, cash, openings, before, currency, months);
  return {
    from,
    to,
    currency,
    decimals: decimalsOf(currency) ?? null,
    months,
    ...figures,
    changedWhileReading: BigInt(figures.end.at(-1)!.amount) !== cashIn(after.rows, currency),
    unsettled,
    final: before.final && read.final && after.final,
    closedThrough,
  };
}
