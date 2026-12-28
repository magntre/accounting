import type { CompareLine } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';
import { readHistory, type Row } from '../history/read.ts';
import { rateOn } from '../fx/rates.ts';
import type { Rate } from '../fx/rate.ts';
import { formatAmount } from '../money.ts';
import { refused, refusedAll, type Refusal, type Refused } from '../refusal.ts';
import { placedEverywhere } from '../reports/imported.ts';
import { mostDocuments, openOn, paidAfter } from '../reports/owed.ts';
import { held, movement, type Net, type PlacedAccount } from '../reports/profit-and-loss.ts';
import { books } from '../reports/reports.ts';
import { foreignHeld, translate } from '../reports/translate.ts';
import { dayBefore, readRange, readRows, type Reads } from '../reports/trial-balance.ts';
import { yearStart } from '../reports/years.ts';
import { candidatesOf, cents, explain, size, type Cause } from './causes.ts';
import type { CompareMapping } from './mapping.ts';
import { missingReasons, seenReasons, type Seen } from './reasons.ts';

export type Ours = { at: Net; yearBefore: Net; unrealised: bigint; converted: string[] };
export type Line = { code: string | null; name: string; theirs: bigint; ours: bigint; foreign: boolean; explained: bigint; open: CompareLine['open'] };
export type Open = { id: string; kind: 'invoice' | 'bill'; number: string; party: string; date: string; currency: string; total: string; paid: string; paidOn?: string };
export type Comparison = { causes: Cause[]; differences: Line[]; small: Line[]; unmatched: { code: string; name: string; theirs: bigint }[]; monthColumn: boolean };

const profit = ({ type }: PlacedAccount) => type === 'income' || type === 'expense';

export function unknownCodes(chart: PlacedAccount[], { file, retained, unrealised, together }: CompareMapping): Refused | undefined {
  const known = new Set(chart.map(({ code }) => code));
  const named = [...file.accounts.values(), ...together.flat(), ...[retained, unrealised].filter((code) => code !== undefined)];
  const unknown = [...new Set(named)].filter((code) => !known.has(code)).sort();
  if (!unknown.length) return undefined;
  return refusedAll(unknown.map((value) => ({ code: 'unknown_code', message: `no account of the chart has the code ${value}`, value })));
}

export function compareBalances(
  chart: PlacedAccount[],
  currency: string,
  ours: Ours,
  rows: Row[],
  mapping: CompareMapping,
  seen: Seen[],
): Comparison | Refused {
  const lines = new Map<string, Line & { profit: boolean }>();
  const group = new Map(mapping.together.flatMap((codes) => codes.map((code) => [code, codes.join(' + ')])));
  const byCode = new Map(chart.map((account) => [account.code, account]));
  const lineOf = (code: string | null, name: string) => {
    const key = code === null ? `none ${name}` : (group.get(code) ?? code);
    const found = lines.get(key) ?? { code: code === null ? null : key, name, theirs: 0n, ours: 0n, foreign: false, explained: 0n, open: [], profit: false };
    lines.set(key, found);
    return found;
  };
  const add = (account: PlacedAccount, amount: bigint) => {
    const line = lineOf(account.code, account.name);
    line.ours += amount;
    line.profit ||= profit(account);
    line.foreign ||= ours.converted.includes(account.code);
  };

  const byLedgerAccount = new Map(chart.map((account) => [account.ledgerAccount, account]));
  const home = (net: Net) =>
    [...net].flatMap(([key, amount]) => {
      const [ledgerAccount, held] = key.split(' ');
      return held === currency ? [{ ledgerAccount, account: byLedgerAccount.get(ledgerAccount), amount }] : [];
    });
  for (const { ledgerAccount, account, amount } of home(ours.at)) {
    if (account) add(account, amount);
    else lineOf(null, `${ledgerAccount}, not in the chart`).ours += amount;
  }
  let earlier = 0n;
  for (const { account, amount } of home(ours.yearBefore)) {
    if (!account || !profit(account)) continue;
    add(account, -amount);
    earlier += amount;
  }
  if (earlier) {
    const retained = mapping.retained && byCode.get(mapping.retained);
    if (!retained) {
      const message = `there are profits of earlier years, ${formatAmount(earlier, currency)} with debits positive: name in retained an account of ours to hold them, an equity account when the chart has none for them, and map theirs to it in accounts`;
      return refused({ code: 'no_retained', message });
    }
    add(retained, earlier);
  }
  if (ours.unrealised) {
    const account = mapping.unrealised && byCode.get(mapping.unrealised);
    if (account) add(account, -ours.unrealised);
    else lineOf(null, 'Unrealised exchange difference').ours -= ours.unrealised;
  }

  const unmatched: Comparison['unmatched'] = [];
  for (const { account: written, description, debit, credit } of rows) {
    const account = byCode.get(mapping.file.accounts.get(written) ?? written);
    if (!account) {
      unmatched.push({ code: written, name: description, theirs: debit - credit });
      continue;
    }
    const line = lineOf(account.code, account.name);
    line.theirs += debit - credit;
    line.profit ||= profit(account);
  }

  const all = [...lines.values()].sort((left, right) => Number(left.code === null) - Number(right.code === null) || (left.code ?? '').localeCompare(right.code ?? '') || left.name.localeCompare(right.name));
  for (const line of all) {
    const members = mapping.together.find((codes) => codes.join(' + ') === line.code);
    if (members) line.name = members.map((code) => byCode.get(code)!.name).join(' + ');
  }
  const earned = all.filter((line) => line.profit && (line.theirs || line.ours));

  const lineAt = (code: string) => group.get(code) ?? code;
  const moved = ({ code, earlierYear }: Seen) => {
    const account = byCode.get(code);
    return !!account && earlierYear && profit(account);
  };
  const candidates = candidatesOf(
    seen,
    (reason) => {
      const counted = moved(reason) ? mapping.retained : reason.code;
      return counted === undefined ? undefined : lineAt(counted);
    },
    moved,
  );
  const controls = new Set(chart.filter(({ role }) => role === 'receivable' || role === 'payable').map(({ code }) => lineAt(code)));
  const left = new Map(all.flatMap(({ code, theirs, ours: mine }) => (code === null ? [] : [[code, mine - theirs] as const])));
  const earning = new Set(earned.flatMap(({ code }) => (code === null ? [] : [code])));
  const causes = explain(candidates, left, controls, earning);
  for (const line of all) {
    const rest = line.code === null ? undefined : left.get(line.code);
    if (rest !== undefined) line.explained = line.ours - line.theirs - rest;
  }

  const short = earned.filter((line) => size(unexplained(line)) > cents && line.theirs * line.ours >= 0n && size(line.theirs) < size(line.ours));
  const monthColumn = earned.length >= 3 && short.length * 4 >= earned.length * 3;

  const small = all.filter((line) => unexplained(line) !== 0n && size(unexplained(line)) <= cents);
  const shown = ({ profit: _, ...line }: Line & { profit: boolean }) => line;
  return {
    causes,
    differences: all.filter((line) => size(unexplained(line)) > cents).map(shown),
    small: small.map(shown),
    unmatched,
    monthColumn,
  };
}

export const unexplained = ({ theirs, ours, explained }: Line) => ours - theirs - explained;

export function openOfTheSame(chart: PlacedAccount[], currency: string, lines: Line[], documents: Open[]): void {
  for (const [kind, role, sign] of [['invoice', 'receivable', 1n], ['bill', 'payable', -1n]] as const) {
    const code = chart.find((account) => account.role === role)?.code;
    const line = lines.find((found) => code !== undefined && found.code?.split(' + ').includes(code));
    if (!line || line.explained) continue;
    const wanted = unexplained(line) * sign;
    line.open = documents
      .filter((document) => document.kind === kind && document.currency === currency && BigInt(document.total) - BigInt(document.paid) === wanted)
      .map(({ id, number, date, paidOn }) => ({ of: `${kind} ${number} of ${date}`, link: { to: kind, id }, ...(paidOn && { paidOn }) }));
  }
}

export function otherWayRound(lines: Line[]): (readonly [Line, Line])[] {
  const bare = lines.filter((line) => line.code !== null && !line.explained);
  return [...Map.groupBy(bare, (line) => size(unexplained(line))).values()].flatMap(([first, second, third]) =>
    first && second && !third && unexplained(first) === -unexplained(second) ? [[first, second] as const] : [],
  );
}

export type Compared = Comparison & { date: string; currency: string; waiting: number };

export async function compareTrialBalance(
  database: Database,
  ledger: Reads,
  tenant: string,
  bytes: Uint8Array,
  { date, mapping, maxAgeDays }: { date: string; mapping: CompareMapping; maxAgeDays: number },
): Promise<Compared | Refused> {
  const base = await held(database, tenant);
  if ('refused' in base) return base;
  const { opening, history } = base;
  if (opening && date < opening.date) return refused({ code: 'before_opening', message: `the books start on ${opening.date}` });
  if (!history.length) return refused({ code: 'no_balance_date', message: 'the books have no balance date: give one first' });
  const found = await books<PlacedAccount>(database, tenant, date);
  if ('refused' in found) return found;
  const { ledgerId, currency, unsettled } = found;
  const chart = placedEverywhere(found.chart);
  const unknown = unknownCodes(chart, mapping);
  if (unknown) return unknown;
  const file = readHistory(bytes, mapping.file, { currency, startsOn: date, endsOn: date });
  if ('refused' in file) return file;
  if (file.debit !== file.credit) {
    return refused({ code: 'unbalanced', message: 'the debits and credits of the file differ: check the columns named' });
  }
  const at = (day: string) => readRows(ledger, { tenant, ledgerId, date: day, chart: found.chart });
  const range = await readRange(at, { from: yearStart(date, history), to: date });
  if (range.changed) return refused({ code: 'changed_while_reading', message: 'the books changed while they were read: run it again' });
  const nothing = { rows: [] };
  const booked = movement(nothing, range.end);
  const yearBefore = movement(nothing, range.start);
  const abroad = [yearBefore, booked].flatMap((net) => foreignHeld(chart, currency, net)).find(({ account }) => profit(account));
  if (abroad) {
    const message = `account ${abroad.account.code} holds ${abroad.currency}: income and expense in a foreign currency cannot be compared`;
    return refused({ code: 'foreign_profit', message });
  }
  const foreign = foreignHeld(chart, currency, booked);
  const missing: Refusal[] = [];
  const rates = await database.withTenant(tenant, async (client) => {
    const taken = new Map<string, Rate>();
    for (const wanted of new Set(foreign.map((balance) => balance.currency))) {
      const rate = await rateOn(client, tenant, wanted, date, maxAgeDays);
      if ('refused' in rate) missing.push(...rate.refused);
      else taken.set(wanted, rate);
    }
    return taken;
  });
  if (missing.length) return refusedAll(missing);
  const translated = translate(chart, currency, booked, rates);
  if (!translated) return refused({ code: 'too_large', message: `a foreign balance is too large to value at ${date}` });
  const ours = {
    at: translated.at,
    yearBefore,
    unrealised: translated.difference,
    converted: translated.converted.map(({ code }) => code),
  };
  const yearFrom = yearStart(date, history);
  const { documents, seen } = await database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<Open>(openOn, [tenant, date]);
    const open = rows.length > mostDocuments ? [] : rows;
    const later = await client.query<{ id: string; day: string }>(paidAfter, [tenant, date, open.map(({ id }) => id)]);
    const paidOn = new Map(later.rows.map(({ id, day }) => [id, day]));
    const documents = open.map((document) => ({ ...document, paidOn: paidOn.get(document.id) }));
    const known = await seenReasons(client, tenant, date, currency, yearFrom);
    return { documents, seen: [...known, ...(await missingReasons(client, tenant, date, currency, yearFrom, documents))] };
  });
  const compared = compareBalances(chart, currency, ours, file.rows, mapping, seen);
  if ('refused' in compared) return compared;
  openOfTheSame(chart, currency, compared.differences, documents);
  return { ...compared, date, currency, waiting: unsettled.count };
}
