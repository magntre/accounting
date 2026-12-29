import type { BalanceSheet, Figure, StatementSection } from '../../../../libs/api/src/routes.ts';
import type { AccountType, ReportLines } from '../countries/report.ts';
import type { Database } from '../database/database.ts';
import { bankBookedLater, lateRows } from './booked-later.ts';
import { atCarried } from './carried.ts';
import { heldAt } from './fx-position.ts';
import { holds, importedYear, marksOf, placedEverywhere } from './imported.ts';
import type { Rate } from '../fx/rate.ts';
import { rateOn } from '../fx/rates.ts';
import { decimalsOf } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import { lineOf } from './lines.ts';
import { notCoded } from './not-coded.ts';
import { held, movement, unconvertedOf, type Net, type PlacedAccount } from './profit-and-loss.ts';
import { books } from './reports.ts';
import { foreignHeld, translate, type Rates } from './translate.ts';
import { dayBefore, readRange, readRows, type Reads } from './trial-balance.ts';
import { yearStart } from './years.ts';

export type Balances = { at: Net; yearBefore: Net | null; rates?: Rates };

const sides = [
  ['assets', 'asset'],
  ['liabilities', 'liability'],
  ['equity', 'equity'],
] as const;

type Placing = { line: string; code: string; name: string; amounts: [bigint, bigint] };

export function buildBalanceSheet(
  chart: PlacedAccount[],
  reportLines: ReportLines,
  currency: string,
  current: Balances,
  earlier: Balances | null,
): Pick<BalanceSheet, 'sections' | 'difference' | 'unconverted' | 'converted'> {
  const money = (amount: bigint) => ({ amount: String(amount), currency });
  const figure = ([amount, before]: readonly [bigint, bigint]): Figure => ({
    amount: money(amount),
    earlier: earlier ? money(before) : null,
    change: earlier && !asBooked ? money(amount - before) : null,
  });
  const sum = (rows: { amounts: readonly [bigint, bigint] }[]) =>
    rows.reduce<[bigint, bigint]>((all, { amounts }) => [all[0] + amounts[0], all[1] + amounts[1]], [0n, 0n]);
  const lineAt = (key: string) => reportLines.lines.find((line) => line.key === key);
  const translated = [current, earlier].map((column) => column?.rates && translate(chart, currency, column.at, column.rates));
  const asBooked = [current, earlier].some((column, which) => column?.rates && !translated[which]);
  const columns = [current, earlier].map((column, which) => column && { ...column, at: translated[which]?.at ?? column.at });
  const homeOf = (net: Net, { ledgerAccount }: PlacedAccount) => net.get(`${ledgerAccount} ${currency}`) ?? 0n;
  const opened = chart.filter(({ ledgerAccount }) => ledgerAccount);

  const placed = new Map<string, Placing>();
  for (const account of opened) {
    const type = account.type as AccountType;
    if (type === 'income' || type === 'expense') continue;
    const own = lineAt(lineOf(account, reportLines)) ?? lineAt(reportLines.defaults[type])!;
    columns.forEach((column, which) => {
      if (!column) return;
      const net = homeOf(column.at, account) * (type === 'asset' ? 1n : -1n);
      if (!net) return;
      const turned = net < 0n && own.turnedKey ? own.turnedKey : null;
      const line = turned ?? own.key;
      const key = `${line} ${account.id}`;
      const row: Placing = placed.get(key) ?? { line, code: account.code, name: account.name, amounts: [0n, 0n] };
      row.amounts[which] = turned ? -net : net;
      placed.set(key, row);
    });
  }

  const profit = opened.filter(({ type }) => type === 'income' || type === 'expense');
  const earned = (net: Net) => -profit.reduce((all, account) => all + homeOf(net, account), 0n);
  const split = columns.map((column) => {
    if (!column) return { retained: 0n, year: 0n, all: 0n };
    const retained = column.yearBefore ? earned(column.yearBefore) : 0n;
    const all = earned(column.at);
    return column.yearBefore ? { retained, year: all - retained, all: 0n } : { retained: 0n, year: 0n, all };
  });
  const earnings: { key: string; name: string; amounts: [bigint, bigint] }[] = (
    [
      ['retained_earnings', 'Retained earnings', 'retained'],
      ['year_earnings', 'Profit this year', 'year'],
      ['earnings', 'Earnings to date', 'all'],
    ] as const
  ).flatMap(([key, name, part]) => {
    const amounts: [bigint, bigint] = [split[0][part], split[1][part]];
    return amounts.some(Boolean) ? [{ key, name, amounts }] : [];
  });
  const unrealised: [bigint, bigint] = [translated[0]?.difference ?? 0n, translated[1]?.difference ?? 0n];
  if (unrealised.some(Boolean)) {
    earnings.push({ key: 'unrealised_exchange', name: 'Unrealised exchange difference', amounts: unrealised });
  }

  const totals: [bigint, bigint][] = [];
  const sections: StatementSection[] = sides.map(([section, type]) => {
    const rows = [...placed.values()].filter(({ line }) => lineAt(line)!.type === type);
    const lines = reportLines.lines
      .filter(({ key }) => rows.some(({ line }) => line === key))
      .map(({ key, name, box }) => {
        const own = rows.filter(({ line }) => line === key);
        const accounts = own.map(({ code, name: held, amounts }) => ({ code, name: held, ...figure(amounts) }));
        return { key, name, box: box ?? null, accounts, ...figure(sum(own)) };
      });
    const derived = type === 'equity' ? earnings : [];
    const total = sum([...rows, ...derived]);
    totals.push(total);
    const added = derived.map(({ key, name, amounts }) => ({ key, name, box: null, accounts: [], ...figure(amounts) }));
    return { key: section, lines: [...lines, ...added], ...figure(total) };
  });

  const [assets, liabilities, equity] = totals;
  return {
    sections,
    difference: figure([assets[0] - liabilities[0] - equity[0], assets[1] - liabilities[1] - equity[1]]),
    unconverted: unconvertedOf(opened, currency, columns[0]!.at, columns[1]?.at ?? null),
    converted: translated.flatMap((column, which) => column?.converted.map((held) => ({ ...held, yearEarlier: which === 1 })) ?? []),
  };
}

const nothing = { rows: [] };

export async function balanceSheet(
  database: Database,
  ledger: Reads,
  tenant: string,
  { date, compare, maxAgeDays, carried = false }: { date: string; compare: boolean; maxAgeDays: number; carried?: boolean },
): Promise<BalanceSheet | Refused> {
  const base = await held(database, tenant);
  if ('refused' in base) return base;
  const { opening, history, reportLines } = base;
  const found = await books<PlacedAccount>(database, tenant, date);
  if ('refused' in found) return found;
  const { ledgerId, currency, chart, unsettled, closedThrough } = found;
  const profit = chart.filter(({ type }) => type === 'income' || type === 'expense');
  const read = async (day: string) => {
    const at = (asked: string) =>
      readRows(ledger, { tenant, ledgerId, date: asked, chart: asked === day ? chart : profit });
    if (!history.length) {
      const end = await at(day);
      return { reads: [end], changed: false, balances: { at: movement(nothing, end), yearBefore: null } };
    }
    const { start, end, changed } = await readRange(at, { from: yearStart(day, history), to: day });
    const balances = { at: movement(nothing, end), yearBefore: movement(nothing, start) };
    return { reads: [start, end], changed, balances };
  };
  const closing = async (day: string, net: Net): Promise<Rates> => {
    const wanted = [...new Set(foreignHeld(chart, currency, net).map((balance) => balance.currency))];
    if (!wanted.length) return new Map();
    return database.withTenant(tenant, async (client) => {
      const rates = new Map<string, Rate>();
      for (const held of wanted) {
        const rate = await rateOn(client, tenant, held, day, maxAgeDays);
        if (!('refused' in rate)) rates.set(held, rate);
      }
      return rates;
    });
  };
  const asCarried = async (day: string, net: Net): Promise<Net> => {
    const foreign = foreignHeld(chart, currency, net).length > 0;
    const held = foreign ? await database.withTenant(tenant, (client) => heldAt(client, tenant, day, currency)) : [];
    return atCarried(chart, currency, net, held);
  };
  const column = async (day: string) => {
    const year = await importedYear(database, tenant, day);
    const booked = opening && day < opening.date ? undefined : await read(day);
    if (year) {
      const balances: Balances = { at: year.net, yearBefore: new Map() };
      const notAdded = Boolean(booked && holds(booked.balances.at));
      return { reads: booked?.reads ?? [], changed: false, balances, imported: true, notAdded };
    }
    if (!booked) return undefined;
    const valued = carried
      ? { at: await asCarried(day, booked.balances.at) }
      : { rates: await closing(day, booked.balances.at) };
    return { ...booked, balances: { ...booked.balances, ...valued }, imported: false, notAdded: false };
  };
  const current = await column(date);
  if (!current) return refused({ code: 'before_opening', message: `the books start on ${opening?.date}` });
  const previous = compare && history.length ? dayBefore(yearStart(date, history)) : null;
  const before = previous ? await column(previous) : undefined;
  const blank = current.imported && before && !before.imported && !holds(before.balances.at);
  const earlier = blank ? undefined : before;
  const all = [current, earlier].filter((held) => held !== undefined);
  const built = buildBalanceSheet(placedEverywhere(chart), reportLines, currency, current.balances, earlier?.balances ?? null);
  const byRate = built.converted.length > 0 || built.unconverted.length > 0;
  const banks = bankBookedLater(await database.withTenant(tenant, (client) => lateRows(client, tenant, date)));
  return {
    uncoded: current.imported ? 0 : await notCoded(database, tenant, date),
    ...(banks.length && { bookedLater: banks }),
    date,
    comparedWith: earlier ? previous : null,
    currency,
    decimals: decimalsOf(currency) ?? null,
    ...built,
    oneMoment: all.every(({ reads }) => reads.every(({ oneMoment }) => oneMoment)),
    final: !byRate && !current.imported && !earlier?.imported && current.reads.at(-1)!.final,
    changedWhileReading: all.some(({ changed }) => changed),
    unsettled,
    closedThrough,
    ...marksOf(current, earlier),
  };
}
