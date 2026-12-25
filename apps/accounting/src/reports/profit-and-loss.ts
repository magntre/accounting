import type { Figure, ProfitAndLoss, StatementSection, Unconverted } from '../../../../libs/api/src/routes.ts';
import type { ReportLines, Section } from '../countries/report.ts';
import type { Database } from '../database/database.ts';
import { decimalsOf } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import { registration } from '../tax/settings.ts';
import { lineOf, type Placed } from './lines.ts';
import { books } from './reports.ts';
import { readRows, type ChartAccount, type Read, type Reads } from './trial-balance.ts';
import { yearStart, type BalanceMonth } from './years.ts';

export type PlacedAccount = ChartAccount & Placed;
export type Range = { from: string; to: string };
export type Net = Map<string, bigint>;
export type Opening = { date: string; profit: boolean } | undefined;

const sections: Section[] = ['sales', 'direct_costs', 'other_income', 'expenses', 'income_tax'];

const isoDay = (time: number) => new Date(time).toISOString().slice(0, 10);

export function dayBefore(date: string): string {
  return isoDay(Date.parse(`${date}T00:00:00Z`) - 86_400_000);
}

export function yearEarlier(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  const last = (of: number) => new Date(Date.UTC(of, month, 0)).getUTCDate();
  const earlier = day === last(year) ? last(year - 1) : day;
  return isoDay(Date.UTC(year - 1, month - 1, earlier));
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
): Pick<ProfitAndLoss, 'sections' | 'grossProfit' | 'netProfit' | 'netProfitAfterTax' | 'unconverted'> {
  const money = (amount: bigint) => ({ amount: String(amount), currency });
  const figure = (amount: bigint, before: bigint): Figure => ({
    amount: money(amount),
    earlier: earlier ? money(before) : null,
    change: earlier ? money(amount - before) : null,
  });
  const profitAccounts = chart.filter(({ type, ledgerAccount }) => ledgerAccount && (type === 'income' || type === 'expense'));
  const placed = profitAccounts.map((account) => {
    const found = reportLines.lines.find(({ key }) => key === lineOf(account, reportLines));
    const line = found ?? reportLines.lines.find(({ key }) => key === reportLines.defaults[account.type as 'income']);
    const sign = account.type === 'income' ? -1n : 1n;
    const net = (from: Net | null) => sign * (from?.get(`${account.ledgerAccount} ${currency}`) ?? 0n);
    return { account, line: line!, amount: net(current), before: net(earlier) };
  });
  const used = placed.filter(({ amount, before }) => amount || before);
  const sum = (rows: typeof used) =>
    [rows.reduce((all, row) => all + row.amount, 0n), rows.reduce((all, row) => all + row.before, 0n)] as const;
  const totals = new Map<Section, readonly [bigint, bigint]>();
  const built: StatementSection[] = sections.map((section) => {
    const inSection = used.filter(({ line }) => line.section === section);
    totals.set(section, sum(inSection));
    const lines = reportLines.lines
      .filter(({ key }) => inSection.some(({ line }) => line.key === key))
      .map(({ key, name, box }) => {
        const own = inSection.filter(({ line }) => line.key === key);
        const accounts = own.map(({ account, amount, before }) => ({
          code: account.code,
          name: account.name,
          ...figure(amount, before),
        }));
        return { key, name, box: box ?? null, accounts, ...figure(...sum(own)) };
      });
    return { key: section, lines, ...figure(...totals.get(section)!) };
  });
  const after = (which: 0 | 1) => {
    const of = (section: Section) => totals.get(section)![which];
    const gross = of('sales') - of('direct_costs');
    const net = gross + of('other_income') - of('expenses');
    return { gross, net, taxed: net - of('income_tax') };
  };
  const [now, then] = [after(0), after(1)];
  return {
    sections: built,
    grossProfit: figure(now.gross, then.gross),
    netProfit: figure(now.net, then.net),
    netProfitAfterTax: figure(now.taxed, then.taxed),
    unconverted: unconvertedOf(profitAccounts, currency, current, earlier),
  };
}

export async function held(database: Database, tenant: string) {
  return database.withTenant(tenant, async (client) => {
    const found = await registration(client, tenant);
    if ('refused' in found) return found;
    const { rows } = await client.query<NonNullable<Opening>>(
      `SELECT p.posting_date::text AS date, EXISTS (SELECT FROM posting_lines l
           JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
           WHERE l.tenant_id = p.tenant_id AND l.posting_id = p.id AND a.type IN ('income', 'expense')) AS profit
       FROM postings p WHERE p.tenant_id = $1 AND p.kind = 'opening' AND p.state <> 'refused'
         AND NOT EXISTS (SELECT FROM postings r WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id
           AND r.state = 'booked')
       ORDER BY p.created_at DESC LIMIT 1`,
      [tenant],
    );
    return { history: found.balances, reportLines: found.country.reportLines, opening: rows.at(0) };
  });
}

const amounts = ({ rows }: Read) =>
  rows.map((row) => `${row.account_id} ${row.currency} ${row.debits} ${row.credits}`).sort().join();

export async function readRange(read: (date: string) => Promise<Read>, { from, to }: Range) {
  let start = await read(dayBefore(from));
  let end = await read(to);
  let changed = false;
  for (let again = 0; again < 2 && !(start.final && start.oneMoment); again += 1) {
    const now = await read(dayBefore(from));
    changed = amounts(now) !== amounts(start);
    start = now;
    if (!changed) break;
    if (again === 0) end = await read(to);
  }
  return { start, end, changed };
}

export async function profitAndLoss(
  database: Database,
  ledger: Reads,
  tenant: string,
  { from, to, compare }: Range & { compare: boolean },
): Promise<ProfitAndLoss | Refused> {
  const base = await held(database, tenant);
  if ('refused' in base) return base;
  const unfit = judgeRange({ from, to }, base.opening, base.history);
  if (unfit) return unfit;
  const found = await books<PlacedAccount>(database, tenant, to);
  if ('refused' in found) return found;
  const { ledgerId, currency, chart, unsettled } = found;
  const counted = chart.filter(({ type }) => type === 'income' || type === 'expense');
  const read = (date: string) => readRows(ledger, { tenant, ledgerId, date, chart: counted });
  const current = await readRange(read, { from, to });
  const earlier = { from: yearEarlier(from), to: yearEarlier(to) };
  const comparable = compare && !judgeRange(earlier, base.opening, base.history);
  const before = comparable ? await readRange(read, earlier) : null;
  const reads = [current, before].flatMap((range) => (range ? [range] : []));
  return {
    from,
    to,
    comparedWith: before ? earlier : null,
    currency,
    decimals: decimalsOf(currency) ?? null,
    ...buildProfitAndLoss(
      chart,
      base.reportLines,
      currency,
      movement(current.start, current.end),
      before && movement(before.start, before.end),
    ),
    oneMoment: reads.every(({ start, end }) => start.oneMoment && end.oneMoment),
    final: current.end.final,
    changedWhileReading: reads.some(({ changed }) => changed),
    unsettled,
  };
}
