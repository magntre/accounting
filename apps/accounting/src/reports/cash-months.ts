import type { AccountRole } from '../../../../libs/api/src/account-roles.ts';
import type { CashMonths, CashRow } from '../../../../libs/api/src/routes.ts';
import { current, listed, uncoded, waiting } from '../bank/views.ts';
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

type Figures = Pick<CashMonths, 'start' | 'opened' | 'between' | 'exchanged' | 'moneyIn' | 'moneyOut' | 'end' | 'unconverted'>;

const sum = (amounts: bigint[]) => amounts.reduce((total, amount) => total + amount, 0n);

type CashChart = ChartAccount & { role?: AccountRole | null };

const exchanging: ReadonlySet<AccountRole> = new Set(['fx_clearing', 'fx_result']);

const owing: ReadonlySet<AccountRole> = new Set(['receivable', 'payable']);

function cashIn(rows: Read['rows'], currency: string): bigint {
  return sum(rows.filter((row) => row.currency === currency).map((row) => BigInt(row.debits) - BigInt(row.credits)));
}

export function buildCashMonths(
  lines: CashLine[],
  chart: CashChart[],
  cash: ReadonlySet<string>,
  openings: ReadonlySet<string>,
  reversals: ReadonlySet<string>,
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
  const [opened, between, exchanged] = [none(), none(), none()];
  const roles = new Map(chart.map(({ id, role }) => [id, role ?? undefined]));
  const tax = chart.find(({ role }) => role === 'tax')?.id;
  const abroad = new Set(lines.filter((line) => cash.has(line.account) && line.currency !== currency).map(({ entryId }) => entryId));
  const abroadLegs = Map.groupBy(lines.filter((line) => line.currency !== currency && roles.get(line.account) !== 'fx_clearing'), ({ entryId }) => entryId);
  const settledFor = (entryId: string) => {
    const [account, ...more] = new Set(abroadLegs.get(entryId)?.map((leg) => leg.account));
    return account && !more.length && owing.has(roles.get(account)!) ? account : undefined;
  };
  const entries = Map.groupBy(lines.filter((line) => line.currency === currency && touching.has(line.entryId)), ({ entryId }) => entryId);
  const received = new Map<string, bigint[]>();
  const paid = new Map<string, bigint[]>();
  const debit = ({ side, amount }: CashLine) => (side === 'SIDE_DEBIT' ? BigInt(amount) : -BigInt(amount));
  for (const [entryId, legs] of entries) {
    const month = months.findIndex(({ to }) => legs[0]!.date <= to);
    const banked = sum(legs.filter(({ account }) => cash.has(account)).map(debit));
    if (openings.has(entryId)) {
      opened[month]! += banked;
      continue;
    }
    const others = legs.filter(({ account }) => !cash.has(account));
    const transferred = others.filter(({ account }) => roles.get(account) === 'transfers');
    const converted = abroad.has(entryId) ? others.filter(({ account }) => exchanging.has(roles.get(account)!)) : [];
    const [onItsWay, toAnotherCurrency] = [-sum(transferred.map(debit)), -sum(converted.map(debit))];
    between[month]! += onItsWay;
    exchanged[month]! += toAnotherCurrency;
    const apart = new Set([...transferred, ...converted]);
    const moved = banked - onItsWay - toAnotherCurrency;
    const [rows, direction] = (reversals.has(entryId) ? -moved : moved) < 0n ? [paid, -1n] : [received, 1n];
    const document = abroad.has(entryId) ? undefined : settledFor(entryId);
    for (const leg of others) {
      if (apart.has(leg)) continue;
      const role = roles.get(leg.account);
      const settled = exchanging.has(role!) ? document : undefined;
      const account = settled ?? (role === 'tax_pending' && tax ? tax : leg.account);
      const row = rows.get(account) ?? none();
      row[month]! -= direction * debit(leg);
      rows.set(account, row);
    }
  }
  const money = (amount: bigint) => ({ amount: String(amount), currency });
  const side = (rows: Map<string, bigint[]>) => {
    const found = [...rows]
      .filter(([, amounts]) => amounts.some(Boolean))
      .map(([id, amounts]) => ({ account: byId.get(id)!, amounts, total: sum(amounts) }))
      .sort((a, b) => (a.total < b.total ? 1 : a.total > b.total ? -1 : compare(a.account.code, b.account.code)));
    const columns = months.map((_, month) => sum(found.map(({ amounts }) => amounts[month]!)));
    return {
      columns,
      shown: {
        rows: found.map(({ account: { code, name }, amounts, total }): CashRow =>
          ({ code, name, months: amounts.map(money), total: money(total) })),
        total: { months: columns.map(money), total: money(sum(columns)) },
      },
    };
  };
  const [moneyIn, moneyOut] = [side(received), side(paid)];
  const start: bigint[] = [];
  const end: bigint[] = [];
  months.forEach((_, month) => {
    start.push(balance);
    balance += opened[month]! + between[month]! + exchanged[month]! + moneyIn.columns[month]! - moneyOut.columns[month]!;
    end.push(balance);
  });
  return {
    start: start.map(money),
    opened: opened.map(money),
    between: between.map(money),
    exchanged: exchanged.map(money),
    moneyIn: moneyIn.shown,
    moneyOut: moneyOut.shown,
    end: end.map(money),
    unconverted: [...unconverted].sort(),
  };
}

const cashAccounts = 'SELECT account_id AS id, currency FROM bank_accounts WHERE tenant_id = $1';

export const linesNotCoded = `SELECT count(*)::int AS lines FROM ${listed}
  WHERE v.tenant_id = $1 AND ${current} AND l.removed_at IS NULL AND ((${uncoded}) OR (${waiting}))
    AND v.line_date BETWEEN $2 AND $3 AND b.currency = $4`;

export const reversalEntries = `SELECT entry_id AS id FROM postings
  WHERE tenant_id = $1 AND entry_id = ANY($2) AND reverses_posting_id IS NOT NULL AND state = 'booked'`;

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
  const found = await books<CashChart>(database, tenant, to);
  if ('refused' in found) return found;
  const { ledgerId, currency, chart, unsettled, closedThrough } = found;
  const { imported, held, notCoded } = await database.withTenant(tenant, async (client) => ({
    imported: (await client.query(importedWithin, [tenant, from, to])).rowCount,
    held: (await client.query<{ id: string; currency: string }>(cashAccounts, [tenant])).rows,
    notCoded: (await client.query<{ lines: number }>(linesNotCoded, [tenant, from, to, currency])).rows[0]!.lines,
  }));
  const cash = new Set(held.map(({ id }) => id));
  if (imported) {
    return refused({ code: 'imported_year', message: 'an imported year has no entries to follow the money by' });
  }
  const banked = chart.filter(({ id }) => cash.has(id));
  const home = new Set(held.filter((account) => account.currency === currency).map(({ id }) => id));
  const counted = banked.filter(({ id }) => home.has(id));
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
  const [openings, reversals] = await database.withTenant(tenant, async (client) => {
    const found = async (query: string) => new Set((await client.query<{ id: string }>(query, [tenant, moving])).rows.map(({ id }) => id));
    return [await found(openingEntries), await found(reversalEntries)] as const;
  });
  const figures = buildCashMonths(lines, chart, cash, openings, reversals, before, currency, months);
  return {
    from,
    to,
    currency,
    decimals: decimalsOf(currency) ?? null,
    months,
    ...figures,
    uncoded: notCoded,
    accounts: counted.map(({ code, name }) => ({ code, name })),
    changedWhileReading: BigInt(figures.end.at(-1)!.amount) !== cashIn(after.rows, currency),
    unsettled,
    final: before.final && read.final && after.final,
    closedThrough,
  };
}
