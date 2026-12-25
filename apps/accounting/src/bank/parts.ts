import type { Dated } from '../tax/settings.ts';
import type { Country } from '../countries/country.ts';
import type { Day, TaxCode } from '../countries/tax.ts';
import { refused, type Refusal, type Refused } from '../refusal.ts';
import { atMost } from '../money.ts';
import { signedAmount } from './statement.ts';

export const mostParts = 50;
export const partsBytes = 32 * 1024;

export type Part = { account: string; amount: string; tax?: string; reason?: string; supplyInfo?: string };
export type Account = { id: string; code: string; role: string | null; bank: boolean };
export type Side = 'debit' | 'credit';
export type EntryPart = { account: string; side: Side; amount: bigint };
export type SupplyInfo = 'held' | 'not_held';

export type TaxRow = {
  position: number;
  direction: TaxCode['direction'];
  code: string;
  reason: string | null;
  net: bigint;
  tax: bigint;
  gross: bigint;
  supplyInfo: SupplyInfo | null;
};

export type Coding = { lines: EntryPart[]; rows: TaxRow[]; warnings: string[]; hints: string[] };

export type Given = {
  line: { date: Day; amount: bigint; currency: string; bank: string };
  accounts: Account[];
  country: Country;
  settings?: Dated;
};

const fields = ['account', 'amount', 'tax', 'reason', 'supplyInfo'];

export function readParts(bytes: Uint8Array): Part[] | Refused {
  const bad = refused({
    code: 'bad_parts',
    message: `the parts are a JSON array of 1 to ${mostParts} objects with account and amount, and tax, reason and supplyInfo as text`,
  });
  if (bytes.length > partsBytes) return bad;
  let given: unknown;
  try {
    given = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return bad;
  }
  if (!Array.isArray(given) || !given.length || given.length > mostParts) return bad;
  const fit = given.every(
    (part) =>
      typeof part === 'object' &&
      part !== null &&
      typeof part.account === 'string' &&
      typeof part.amount === 'string' &&
      Object.entries(part).every(([key, value]) => fields.includes(key) && typeof value === 'string'),
  );
  return fit ? (given as Part[]) : bad;
}

const sideOf = (value: bigint, moneyIn: Side): Side => (value > 0n ? moneyIn : moneyIn === 'debit' ? 'credit' : 'debit');
const size = (value: bigint) => (value < 0n ? -value : value);

function entryPart(account: string, value: bigint, moneyIn: Side): EntryPart[] {
  return value ? [{ account, side: sideOf(value, moneyIn), amount: size(value) }] : [];
}

function accountProblem(account: Account, tax: string | undefined, registered: boolean): string | undefined {
  if (account.bank) return 'a part does not name a bank account: code a transfer to a transit account';
  if (account.role === 'opening_balances') return 'the opening balances account takes no coding';
  if (account.role && account.role !== 'tax') return `the ${account.role} account moves only with documents`;
  if (account.role === 'tax' && registered && tax !== 'outside') return 'the tax account is coded with the code outside';
}

function supplyInfo(part: Part, direction: TaxCode['direction'], tax: bigint): SupplyInfo | null | undefined {
  const asked = direction === 'purchase' && tax !== 0n;
  if (!asked) return part.supplyInfo === undefined ? null : undefined;
  return part.supplyInfo === 'held' || part.supplyInfo === 'not_held' ? part.supplyInfo : undefined;
}

export function judgeCoding(parts: Part[], { line, accounts, country, settings }: Given): Coding | Refused {
  const problems: Refusal[] = [];
  const rows: TaxRow[] = [];
  const lines: EntryPart[] = entryPart(line.bank, line.amount, 'debit');
  const warnings: string[] = [];
  const known = new Map(accounts.map((account) => [account.code, account]));
  const taxAccount = accounts.find(({ role }) => role === 'tax');
  const saleCodes = new Set(
    settings && country.tax.codes(settings).filter(({ direction }) => direction === 'sale').map(({ code }) => code),
  );
  const sold = parts.reduce(
    (sum, part) => (saleCodes.has(part.tax ?? '') ? sum + size(signedAmount(part.amount, line.currency) ?? 0n) : sum),
    0n,
  );
  if (!line.amount) return refused({ code: 'no_amount', message: 'a line of zero moved no money, so it takes no coding' });
  let total = 0n;
  for (const [index, part] of parts.entries()) {
    const position = index + 1;
    const bad = (column: string, code: string, message: string) => problems.push({ code, row: position, column, message });
    const account = known.get(part.account);
    const amount = signedAmount(part.amount, line.currency);
    if (!account) bad('account', 'unknown_account', 'no account has this code');
    const unfit = account && accountProblem(account, part.tax, settings !== undefined);
    if (unfit) bad('account', 'account', unfit);
    if (!amount) {
      bad('amount', 'bad_amount', `an amount is not zero: a sign if any, then digits with the decimals of the currency, ${atMost(line.currency)}`);
      continue;
    }
    total += amount;
    let tax = 0n;
    if (settings) {
      if (part.tax === undefined) {
        bad('tax', 'tax_code', 'a tax code is always chosen');
        continue;
      }
      const money = { minor: amount, currency: line.currency };
      const split = country.tax.split(
        { code: part.tax, reason: part.reason, gross: money, documentGross: { ...money, minor: sold }, date: line.date },
        settings,
      );
      if ('refused' in split) {
        for (const { code, message } of split.refused) bad('tax', code, message);
        continue;
      }
      const { direction } = country.tax.codes(settings).find(({ code }) => code === part.tax)!;
      const held = supplyInfo(part, direction, split.tax);
      if (held === undefined) {
        bad('supplyInfo', 'supply_info', 'say held or not_held for a purchase with tax, and nothing otherwise');
        continue;
      }
      if (held === 'not_held') {
        warnings.push(`part ${position}: the tax is not claimed until the supply information is held`);
      }
      tax = split.tax;
      const booked = direction === 'purchase' ? -1n : 1n;
      rows.push({
        position,
        direction,
        code: part.tax,
        reason: part.reason ?? null,
        net: booked * split.net,
        tax: booked * tax,
        gross: booked * split.gross,
        supplyInfo: held,
      });
    } else if (part.tax !== undefined || part.reason !== undefined || part.supplyInfo !== undefined) {
      bad('tax', 'not-registered', 'not registered for tax on this date, so no tax code applies');
    }
    if (tax && !taxAccount) bad('tax', 'no_tax_account', 'no account has the role tax: run accounts role first');
    if (!account) continue;
    lines.push(...entryPart(account.id, amount - tax, 'credit'));
    if (taxAccount) lines.push(...entryPart(taxAccount.id, tax, 'credit'));
  }
  if (!problems.length && total !== line.amount) {
    problems.push({ code: 'sum', message: 'the parts do not add up to the amount of the line' });
  }
  if (problems.length) return refused(...problems);
  const sales = rows.some((row) => row.direction === 'sale' && row.gross > 0n);
  const hint = "a gateway payout or a customer's payment of an invoice goes to a clearing account with the code outside, not to sales";
  return { lines, rows, warnings, hints: sales ? [hint] : [] };
}
