import { general } from './lines.ts';
import type { BalanceSheet, ProfitAndLoss, StatementSection, Unconverted, YearEnd, YearEndBox, YearEndLine, YearEndLook } from '../../../../libs/api/src/routes.ts';
import type { AccountType, ReportLines, YearEndForm } from '../countries/report.ts';
import type { Database } from '../database/database.ts';
import { addDays, dayAfter, today } from '../dates.ts';
import { refused, type Refused } from '../refusal.ts';
import { balanceSheet } from './balance-sheet.ts';
import { fxPosition } from './fx-position.ts';
import { held, profitAndLoss, timeZoneOf } from './profit-and-loss.ts';
import { books } from './reports.ts';
import { typedLines } from './year-end-typed.ts';
import type { Reads } from './trial-balance.ts';
import { buildMoved, movementsOf, undepreciated, type Chart } from './year-end-moved.ts';
import { yearEnd, yearStart } from './years.ts';

export function buildBoxes(form: YearEndForm, reportLines: ReportLines, currency: string, sections: StatementSection[], typedLines: YearEndLine[] = []): YearEndBox[] {
  const money = (amount: bigint) => ({ amount: String(amount), currency });
  const lines = sections.flatMap((section) => section.lines.map((line) => ({ ...line, section: section.key })));
  const amounts = new Map<string, bigint>();
  const { exceptional } = form;
  const taken = typedLines.flatMap((line) => {
    const code = line.account?.code;
    const from = exceptional.from.find((box) => lines.some((each) => each.box === box && each.accounts.some((account) => account.code === code)));
    return line.box === exceptional.box && from ? [{ from, code: code!, label: line.label, part: BigInt(line.amount.amount) }] : [];
  });
  return form.boxes.map(({ box, name, sum, section, turned, unfilled, typed, needs }) => {
    const named = name ?? reportLines.lines.find((line) => line.box === box)!.name;
    if (unfilled) return { box, name: named, amount: null, accounts: [] };
    if (box === exceptional.box) {
      const moved = taken.map(({ from, code, label, part }) => ({ code, name: label, amount: exceptional.costs.includes(from) ? -part : part }));
      const added = moved.reduce((all, { amount }) => all + amount, 0n);
      amounts.set(box, added);
      const accounts = moved.map(({ code, name, amount }) => ({ code, name, amount: money(amount) }));
      return { box, name: named, amount: moved.length ? money(added) : null, accounts, typed: true };
    }
    if (typed) {
      const held = typedLines.filter((line) => line.box === box);
      const added = held.reduce((all, line) => all + BigInt(line.amount.amount), 0n);
      amounts.set(box, added);
      const accounts = held.map(({ label, amount }) => ({ code: '', name: label, amount }));
      return { box, name: named, amount: held.length ? money(added) : null, accounts, typed: true };
    }
    if (needs && !typedLines.some((line) => line.box === needs)) return { box, name: named, amount: null, accounts: [] };
    const own = lines.filter((line) => (section ? line.section === section : line.box === box));
    const sign = turned ? -1n : 1n;
    const out = taken.filter(({ from }) => from === box);
    const added = sum
      ? sum.reduce((all, part) => all + (part.startsWith('-') ? -amounts.get(part.slice(1))! : amounts.get(part)!), 0n)
      : sign * own.reduce((all, line) => all + BigInt(line.amount.amount), 0n) - out.reduce((all, { part }) => all + part, 0n);
    amounts.set(box, added);
    const accounts = own.flatMap((line) => {
      const listed = line.accounts.length ? line.accounts : [{ code: '', name: line.name, amount: line.amount }];
      return listed.map(({ code, name, amount }) => ({ code, name, amount: money(sign * BigInt(amount.amount)) }));
    });
    const gone = out.map(({ code, label, part }) => ({ code, name: `${label} (to box ${exceptional.box})`, amount: money(-part) }));
    return { box, name: named, amount: money(added), accounts: [...accounts, ...gone] };
  });
}

function holdings(form: YearEndForm, currency: string, boxes: YearEndBox[]) {
  return form.exceptional.from.flatMap((box) => {
    const held = new Map<string, { code: string; name: string; amount: bigint }>();
    for (const { code, name, amount } of boxes.find((each) => each.box === box)!.accounts) {
      const before = held.get(code) ?? { code, name, amount: 0n };
      held.set(code, { ...before, amount: before.amount + BigInt(amount.amount) });
    }
    return [...held.values()].filter(({ code }) => code).map(({ code, name, amount }) => ({ code, name, box, amount: { amount: String(amount), currency } }));
  });
}

function misplaced(exceptional: string, typed: YearEndLine[], held: ReturnType<typeof holdings>): YearEndLook[] {
  const off = typed.flatMap(({ box, account }) => {
    if (box !== exceptional || !account) return [];
    const found = held.filter(({ code }) => code === account.code);
    return !found.length || found.some(({ amount }) => BigInt(amount.amount) < 0n) ? [[account.code, account] as const] : [];
  });
  return [...new Map(off).values()].map((account) => ({ key: 'exceptional', account }));
}

export function buildChecks({ checks }: YearEndForm, currency: string, boxes: YearEndBox[], netProfit: bigint): YearEnd['checks'] {
  const of = (number: string) => BigInt(boxes.find(({ box }) => box === number)!.amount!.amount);
  const difference = (amount: bigint) => ({ amount: String(amount), currency });
  return [
    { key: 'profit', difference: difference(of(checks.profit) - netProfit) },
    { key: 'balance', difference: difference(of(checks.assets) - of(checks.liabilities) - of(checks.equity)) },
  ];
}

const nothingMoved = { boxes: new Map<string, Pick<YearEndBox, 'amount' | 'accounts'>>(), look: [] as YearEndLook[] };

export function lineOf(reportLines: ReportLines, { type, role, bank, reportLine }: Chart[number]) {
  const held = bank ? 'bank' : role;
  return reportLine ?? (held ? reportLines.roleDefaults[held]?.[type as AccountType] : undefined) ?? null;
}

export function unplaced(reportLines: ReportLines, chart: Chart, boxes: YearEndBox[]): YearEndLook[] {
  const used = new Set(boxes.flatMap(({ accounts }) => accounts.flatMap(({ code, amount }) => (amount.amount === '0' ? [] : [code]))));
  return chart.flatMap((account): YearEndLook[] => {
    const { code, name, bank } = account;
    const key = !lineOf(reportLines, account) ? 'no_report_line' : bank && general(account, reportLines) ? 'general_line' : undefined;
    return key && used.has(code) ? [{ key, account: { code, name } }] : [];
  });
}

export function buildYearEnd(
  form: YearEndForm,
  reportLines: ReportLines,
  profit: ProfitAndLoss,
  sheet: BalanceSheet,
  moved = nothingMoved,
  typed: YearEndLine[] = [],
): YearEnd {
  const { currency, decimals, from } = profit;
  const filled = buildBoxes(form, reportLines, currency, [...profit.sections, ...sheet.sections], typed);
  const boxes = filled.map((box) => {
    const fromBooks = moved.boxes.get(box.box);
    return fromBooks ? { box: box.box, name: box.name, ...fromBooks } : box;
  });
  const held = holdings(form, currency, boxes);
  const key = ({ code, currency }: Unconverted) => `${code} ${currency}`;
  const atTheEnd = new Set(sheet.unconverted.map(key));
  const imported = [profit.imported, sheet.imported].filter((marks) => marks !== undefined);
  return {
    ...(imported.length && {
      imported: {
        amount: imported.some(({ amount }) => amount),
        earlier: false,
        notAdded: imported.some(({ notAdded }) => notAdded),
      },
    }),
    form: { name: form.name, edition: form.edition },
    from,
    to: sheet.date,
    currency,
    decimals,
    boxes,
    typed,
    exceptional: { box: form.exceptional.box, accounts: held.filter(({ amount }) => BigInt(amount.amount) > 0n) },
    look: [...uncodedLook(sheet.uncoded), ...moved.look, ...misplaced(form.exceptional.box, typed, held)],
    foreign: null,
    checks: buildChecks(form, currency, boxes, BigInt(profit.netProfit.amount.amount)),
    unconverted: [...sheet.unconverted, ...profit.unconverted.filter((row) => !atTheEnd.has(key(row)))],
    oneMoment: profit.oneMoment && sheet.oneMoment,
    final: profit.final && sheet.final,
    changedWhileReading: profit.changedWhileReading || sheet.changedWhileReading,
    unsettled: sheet.unsettled,
    closedThrough: sheet.closedThrough,
  };
}

export const uncodedLook = (lines: number): YearEndLook[] => (lines ? [{ key: 'uncoded', account: null, lines }] : []);

export function latestYearEnd(day: string, opening: { date: string } | null | undefined, history: Parameters<typeof yearStart>[1]): string {
  const ended = addDays(yearStart(day, history), -1);
  return opening && opening.date >= ended ? yearEnd(day, history) : ended;
}

export async function yearEndPack(
  database: Database,
  ledger: Reads,
  tenant: string,
  { to: asked, maxAgeDays, now }: { to?: string; maxAgeDays: number; now: Date },
): Promise<YearEnd | Refused> {
  const base = await held(database, tenant);
  if ('refused' in base) return base;
  const { history, form, reportLines } = base;
  if (!history.length) return refused({ code: 'no_balance_date', message: 'there is no balance date to find the financial year by' });
  const to = asked ?? latestYearEnd(today(await timeZoneOf(database, tenant), now), base.opening, history);
  const end = yearEnd(to, history);
  if (end !== to) return refused({ code: 'not_year_end', message: `the financial year holding ${to} ends on ${end}`, value: end });
  const range = { from: yearStart(to, history), to };
  const profit = await profitAndLoss(database, ledger, tenant, { range, compare: false, now });
  if ('refused' in profit) return profit;
  const sheet = await balanceSheet(database, ledger, tenant, { date: to, compare: false, maxAgeDays, carried: true });
  if ('refused' in sheet) return sheet;
  const found = await books<Chart[number] & { ledgerAccount: string | null }>(database, tenant, to);
  if ('refused' in found) return found;
  const { currency, chart } = found;
  const imported = [profit.imported, sheet.imported].some((marks) => marks?.amount);
  const opened = base.opening && base.opening.date >= range.from ? base.opening.date : undefined;
  const reason: YearEndLook | undefined = imported
    ? { key: 'imported_year', account: null }
    : opened
      ? { key: base.opening?.profit ? 'opened_with_figures' : 'opened_in_year', account: null, day: dayAfter(opened) }
      : undefined;
  const rows = imported
    ? null
    : await database.withTenant(tenant, (client) => movementsOf(client, tenant, range, form, reportLines, chart));
  const moved = buildMoved(form, reportLines, currency, chart, reason ? null : rows, sheet);
  const pack = buildYearEnd(form, reportLines, profit, sheet, moved, await typedLines(database, tenant, to));
  const position = await fxPosition(database, tenant, to, maxAgeDays);
  const ended = to < today(await timeZoneOf(database, tenant), now);
  const closing: YearEndLook[] = !('refused' in position)
    ? []
    : ended
      ? [{ key: 'no_closing_value', account: null, why: position.refused.map(({ message }) => message).join(', ') }]
      : [{ key: 'closing_value_later', account: null }];
  return {
    ...pack,
    foreign: 'refused' in position ? null : position.rows,
    look: [
      ...(reason ? [reason] : []),
      ...pack.look,
      ...(rows ? undepreciated(form, reportLines, chart, rows, sheet) : []),
      ...unplaced(reportLines, chart, pack.boxes),
      ...closing,
    ],
  };
}
