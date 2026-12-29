import type { PoolClient } from 'pg';
import type { Figure, ProfitAndLoss, StatementSection, Unconverted } from '../../../../libs/api/src/routes.ts';
import { addedPrefix } from '../books/opening-balances.ts';
import type { ReportLines, Section } from '../countries/report.ts';
import type { Database } from '../database/database.ts';
import { today } from '../dates.ts';
import { decimalsOf } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import { registration } from '../tax/settings.ts';
import { holds, importedYear, marksOf, placedEverywhere } from './imported.ts';
import { lineOf, type Placed } from './lines.ts';
import { notCoded } from './not-coded.ts';
import { books } from './reports.ts';
import { dayBefore, readRange, readRows, tooManyRows, type ChartAccount, type Range, type Read, type Reads } from './trial-balance.ts';
import { yearStart, type BalanceMonth } from './years.ts';

export type PlacedAccount = ChartAccount & Placed;
export type Net = Map<string, bigint>;
export type Opening = { date: string; profit: boolean } | undefined;

const sections: Section[] = ['sales', 'direct_costs', 'other_income', 'expenses', 'income_tax'];

const isoDay = (time: number) => new Date(time).toISOString().slice(0, 10);

export function yearEarlier(date: string, monthEndStays = true): string {
  const [year, month, day] = date.split('-').map(Number);
  const last = (of: number) => new Date(Date.UTC(of, month, 0)).getUTCDate();
  const earlier = monthEndStays && day === last(year) ? last(year - 1) : Math.min(day, last(year - 1));
  return isoDay(Date.UTC(year - 1, month - 1, earlier));
}

const mostMonths = 12;

export function monthsOf({ from, to }: Range): Range[] | Refused {
  const [year, month] = from.split('-').map(Number);
  const months: Range[] = [];
  for (let start = from, next = 0; start <= to; next += 1) {
    if (next === mostMonths) return refused({ code: 'too_many_months', message: `month columns cover ${mostMonths} months` });
    const last = isoDay(Date.UTC(year, month + next, 0));
    months.push({ from: start, to: last < to ? last : to });
    start = isoDay(Date.UTC(year, month + next, 1));
  }
  return months;
}

export async function readColumns(
  ledger: Reads,
  books: { tenant: string; ledgerId: string; chart: ChartAccount[] },
  range: Range,
  months: Range[],
) {
  const monthEnds = months.slice(0, -1).map((month) => month.to);
  const read = (date: string) => readRows(ledger, { ...books, date, byAccount: !monthEnds.length });
  try {
    return await readRange(read, range, monthEnds);
  } catch (error) {
    if (!monthEnds.length || !tooManyRows(error)) throw error;
    return refused({ code: 'too_large_for_months', message: 'the books are too large for month columns' });
  }
}

export function monthMovements({ start, points, end }: { start: Read; points: Read[]; end: Read }, months: number): Net[] {
  const balances = [start, ...points, end];
  return Array.from({ length: months }, (_, month) => movement(balances[month], balances[month + 1]));
}

export function judgeRange({ from, to }: Range, opening: Opening, history: readonly BalanceMonth[]): Refused | undefined {
  if (!opening) return undefined;
  if (to < opening.date) return refused({ code: 'before_opening', message: `the books start on ${opening.date}` });
  if (!opening.profit || from > opening.date) return undefined;
  if (!history.length) {
    return refused({ code: 'no_balance_date', message: 'the opening balances carry income or expense: a balance date is needed' });
  }
  const start = yearStart(opening.date, history);
  if (from === start) return undefined;
  const message = `the opening balances of ${opening.date} cannot be split: start on ${start} or after ${opening.date}`;
  return refused({ code: 'opening_split', message });
}

export function currentPeriod(day: string, opening: Opening, history: readonly BalanceMonth[]): Range | Refused {
  if (!history.length) {
    return refused({ code: 'no_balance_date', message: 'there is no balance date to find the financial year by: give from and to' });
  }
  const start = yearStart(day, history);
  const cut = opening && !opening.profit && start < opening.date;
  return { from: cut ? opening.date : start, to: day };
}

export function movement(start: Pick<Read, 'rows'>, end: Pick<Read, 'rows'>): Net {
  const net: Net = new Map();
  for (const [read, sign] of [
    [end, 1n],
    [start, -1n],
  ] as const) {
    for (const row of read.rows) {
      const key = `${row.account_id} ${row.currency}`;
      net.set(key, (net.get(key) ?? 0n) + sign * (BigInt(row.debits) - BigInt(row.credits)));
    }
  }
  return net;
}

export function unconvertedOf(accounts: PlacedAccount[], currency: string, current: Net, earlier: Net | null): Unconverted[] {
  const ranges: [Net, boolean][] = [[current, false], ...(earlier ? [[earlier, true] as [Net, boolean]] : [])];
  const byAccount = new Map(accounts.map((account) => [account.ledgerAccount, account]));
  return ranges.flatMap(([range, yearEarlier]) =>
    [...range]
      .flatMap(([key, net]) => {
        const [ledgerAccount, held] = key.split(' ');
        const account = byAccount.get(ledgerAccount);
        if (!account || held === currency || !net) return [];
        const owed = { amount: String(net < 0n ? -net : net), currency: held };
        const sides = { debit: net < 0n ? null : owed, credit: net < 0n ? owed : null };
        const { code, name } = account;
        return [{ code, name, currency: held, decimals: decimalsOf(held) ?? null, yearEarlier, ...sides }];
      })
      .sort((left, right) => (left.code < right.code ? -1 : left.code > right.code ? 1 : 0)),
  );
}

export function buildProfitAndLoss(
  chart: PlacedAccount[],
  reportLines: ReportLines,
  currency: string,
  current: Net,
  earlier: Net | null,
  months: Net[] = [],
): Pick<ProfitAndLoss, 'sections' | 'grossProfit' | 'netProfit' | 'netProfitAfterTax' | 'unconverted'> {
  const money = (amount: bigint) => ({ amount: String(amount), currency });
  const columns = [current, earlier, ...months];
  const figure = ([amount, before, ...monthly]: bigint[]): Figure => ({
    amount: money(amount),
    earlier: earlier ? money(before) : null,
    change: earlier ? money(amount - before) : null,
    ...(months.length ? { months: monthly.map(money) } : {}),
  });
  const profitAccounts = chart.filter(({ type, ledgerAccount }) => ledgerAccount && (type === 'income' || type === 'expense'));
  const placed = profitAccounts.map((account) => {
    const found = reportLines.lines.find(({ key }) => key === lineOf(account, reportLines));
    const line = found ?? reportLines.lines.find(({ key }) => key === reportLines.defaults[account.type as 'income']);
    const sign = account.type === 'income' ? -1n : 1n;
    const amounts = columns.map((net) => sign * (net?.get(`${account.ledgerAccount} ${currency}`) ?? 0n));
    return { account, line: line!, amounts };
  });
  const used = placed.filter(({ amounts }) => amounts.some(Boolean));
  const sum = (rows: typeof used) => columns.map((_, at) => rows.reduce((all, row) => all + row.amounts[at], 0n));
  const totals = new Map<Section, bigint[]>();
  const built: StatementSection[] = sections.map((section) => {
    const inSection = used.filter(({ line }) => line.section === section);
    totals.set(section, sum(inSection));
    const lines = reportLines.lines
      .filter(({ key }) => inSection.some(({ line }) => line.key === key))
      .map(({ key, name, box }) => {
        const own = inSection.filter(({ line }) => line.key === key);
        const accounts = own.map(({ account, amounts }) => ({ code: account.code, name: account.name, ...figure(amounts) }));
        return { key, name, box: box ?? null, accounts, ...figure(sum(own)) };
      });
    return { key: section, lines, ...figure(totals.get(section)!) };
  });
  const of = (section: Section, at: number) => totals.get(section)![at];
  const gross = columns.map((_, at) => of('sales', at) - of('direct_costs', at));
  const net = gross.map((amount, at) => amount + of('other_income', at) - of('expenses', at));
  return {
    sections: built,
    grossProfit: figure(gross),
    netProfit: figure(net),
    netProfitAfterTax: figure(net.map((amount, at) => amount - of('income_tax', at))),
    unconverted: unconvertedOf(profitAccounts, currency, current, earlier),
  };
}

export async function firstOpening(client: PoolClient, tenant: string): Promise<Opening> {
    const { rows } = await client.query<NonNullable<Opening>>(
      `SELECT p.posting_date::text AS date, EXISTS (SELECT FROM posting_lines l
           JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
           WHERE l.tenant_id = p.tenant_id AND l.posting_id = p.id AND a.type IN ('income', 'expense')) AS profit
       FROM postings p WHERE p.tenant_id = $1 AND p.kind = 'opening' AND p.state <> 'refused'
         AND NOT starts_with(p.external_id, $2)
         AND NOT EXISTS (SELECT FROM postings r WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id
           AND r.state = 'booked')
       ORDER BY p.created_at DESC LIMIT 1`,
      [tenant, addedPrefix],
    );
    return rows.at(0);
}

export async function held(database: Database, tenant: string) {
  return database.withTenant(tenant, async (client) => {
    const found = await registration(client, tenant);
    if ('refused' in found) return found;
    const { reportLines, yearEnd: form } = found.country;
    return { history: found.balances, reportLines, form, opening: await firstOpening(client, tenant) };
  });
}

export async function timeZoneOf(database: Database, tenant: string): Promise<string> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ timeZone: string }>('SELECT time_zone AS "timeZone" FROM books WHERE tenant_id = $1', [tenant]);
    return rows[0].timeZone;
  });
}

export async function profitAndLoss(
  database: Database,
  ledger: Reads,
  tenant: string,
  { range, compare, byMonth = false, now }: { range: Range | null; compare: boolean; byMonth?: boolean; now: Date },
): Promise<ProfitAndLoss | Refused> {
  const base = await held(database, tenant);
  if ('refused' in base) return base;
  const period = range ?? currentPeriod(today(await timeZoneOf(database, tenant), now), base.opening, base.history);
  if ('refused' in period) return period;
  const { from, to } = period;
  const imported = async (range: Range) => {
    const year = await importedYear(database, tenant, range.to);
    return year?.startsOn === range.from ? year : undefined;
  };
  const year = await imported({ from, to });
  const unfit = judgeRange({ from, to }, base.opening, base.history);
  if (unfit && !year) return unfit;
  const months = byMonth ? monthsOf({ from, to }) : [];
  if ('refused' in months) return months;
  const found = await books<PlacedAccount>(database, tenant, to);
  if ('refused' in found) return found;
  const { ledgerId, currency, chart, unsettled, closedThrough } = found;
  const counted = { tenant, ledgerId, chart: chart.filter(({ type }) => type === 'income' || type === 'expense') };
  if (year && months.length) {
    return refused({ code: 'no_months_in_imported_year', message: 'an imported year has no month columns' });
  }
  const booked = await readColumns(ledger, counted, { from, to }, months);
  if ('refused' in booked) return booked;
  const bookedNet = movement(booked.start, booked.end);
  const profit = new Set(counted.chart.map(({ ledgerAccount }) => ledgerAccount));
  const earns = (net: Net) => holds(new Map([...net].filter(([key]) => profit.has(key.split(' ')[0]))));
  const current = { imported: Boolean(year), notAdded: Boolean(year && earns(bookedNet)) };

  const earlierRange = { from: yearEarlier(from, false), to: yearEarlier(to) };
  const column = async () => {
    const year = await imported(earlierRange);
    const read = (date: string) => readRows(ledger, { ...counted, date });
    const unfit = !year && judgeRange(earlierRange, base.opening, base.history);
    const booked = unfit ? undefined : await readRange(read, earlierRange);
    const net = booked && movement(booked.start, booked.end);
    if (year) return { reads: booked, net: year.net, imported: true, notAdded: Boolean(net && earns(net)) };
    if (!booked || !net || (current.imported && !earns(net))) return undefined;
    return { reads: booked, net, imported: false, notAdded: false };
  };
  const earlier = compare ? await column() : undefined;
  const reads = [booked, earlier?.reads].filter((range) => range !== undefined);
  return {
    uncoded: current.imported ? 0 : await notCoded(database, tenant, to, from),
    from,
    to,
    comparedWith: earlier ? earlierRange : null,
    currency,
    decimals: decimalsOf(currency) ?? null,
    months,
    ...buildProfitAndLoss(
      placedEverywhere(chart),
      base.reportLines,
      currency,
      year?.net ?? bookedNet,
      earlier?.net ?? null,
      monthMovements(booked, months.length),
    ),
    oneMoment: reads.every(({ start, end }) => start.oneMoment && end.oneMoment),
    final: !year && !earlier?.imported && booked.end.final,
    changedWhileReading: reads.some(({ changed }) => changed),
    unsettled,
    closedThrough,
    ...marksOf(current, earlier),
  };
}
