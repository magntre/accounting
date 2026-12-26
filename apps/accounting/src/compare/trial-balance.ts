import type { Database } from '../database/database.ts';
import { readHistory, type Row } from '../history/read.ts';
import { rateOn } from '../fx/rates.ts';
import type { Rate } from '../fx/rate.ts';
import { refused, refusedAll, type Refused } from '../refusal.ts';
import { placedEverywhere } from '../reports/imported.ts';
import { held, movement, type Net, type PlacedAccount } from '../reports/profit-and-loss.ts';
import { books } from '../reports/reports.ts';
import { foreignHeld, translate } from '../reports/translate.ts';
import { dayBefore, readRange, readRows, type Reads } from '../reports/trial-balance.ts';
import { yearStart } from '../reports/years.ts';
import type { CompareMapping } from './mapping.ts';
import { seenReasons, type Seen } from './reasons.ts';

export const cents = 5n;

export type Ours = { at: Net; yearBefore: Net; unrealised: bigint; converted: string[] };
export type Line = { code: string | null; name: string; theirs: bigint; ours: bigint; foreign: boolean; seen: Reason[] };
export type Reason = Pick<Seen, 'what' | 'amount'>;
export type Comparison = { differences: Line[]; small: Line[]; unmatched: { code: string; name: string; theirs: bigint }[]; monthColumn: boolean };

const profit = ({ type }: PlacedAccount) => type === 'income' || type === 'expense';
const size = (amount: bigint) => (amount < 0n ? -amount : amount);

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
    const found = lines.get(key) ?? { code: code === null ? null : key, name, theirs: 0n, ours: 0n, foreign: false, seen: [], profit: false };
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
      return refused({ code: 'no_retained', message: 'there are profits of earlier years: the mapping names retained, the account that holds them' });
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

  for (const { what, code, amount, earlierYear } of seen) {
    const account = byCode.get(code);
    const counted = account && earlierYear && profit(account) ? mapping.retained : code;
    const line = counted === undefined ? undefined : lines.get(group.get(counted) ?? counted);
    if (!line) continue;
    const reason = line.seen.find((found) => found.what === what);
    if (reason) reason.amount += amount;
    else line.seen.push({ what, amount });
  }

  const all = [...lines.values()].sort((left, right) => Number(left.code === null) - Number(right.code === null) || (left.code ?? '').localeCompare(right.code ?? '') || left.name.localeCompare(right.name));
  const differing = all.filter(({ theirs, ours: mine }) => theirs !== mine);
  const small = differing.filter(({ theirs, ours: mine }) => size(mine - theirs) <= cents);
  const earned = all.filter((line) => line.profit && (line.theirs || line.ours));
  const off = earned.filter(({ theirs, ours: mine }) => size(mine - theirs) > cents);
  const shown = ({ profit: _, ...line }: Line & { profit: boolean }) => line;
  return {
    differences: differing.filter((line) => !small.includes(line)).map(shown),
    small: small.map(shown),
    unmatched,
    monthColumn: earned.length >= 3 && off.length * 4 >= earned.length * 3,
  };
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
  const rates = await database.withTenant(tenant, async (client) => {
    const taken = new Map<string, Rate>();
    for (const wanted of new Set(foreign.map((balance) => balance.currency))) {
      const rate = await rateOn(client, tenant, wanted, date, maxAgeDays);
      if (!('refused' in rate)) taken.set(wanted, rate);
    }
    return taken;
  });
  const translated = translate(chart, currency, booked, rates);
  if (!translated) return refused({ code: 'no_rate', message: `a foreign balance has no rate for ${date}` });
  const ours = {
    at: translated.at,
    yearBefore,
    unrealised: translated.difference,
    converted: translated.converted.map(({ code }) => code),
  };
  const seen = await database.withTenant(tenant, (client) => seenReasons(client, tenant, date, currency, yearStart(date, history)));
  const compared = compareBalances(chart, currency, ours, file.rows, mapping, seen);
  return 'refused' in compared ? compared : { ...compared, date, currency, waiting: unsettled.count };
}
