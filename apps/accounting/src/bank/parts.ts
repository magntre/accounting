import type { Dated } from '../tax/settings.ts';
import type { Country } from '../countries/country.ts';
import type { Day, TaxCode } from '../countries/tax.ts';
import { refused, type Refusal, type Refused } from '../refusal.ts';
import { judgeAllocation, type Allocation, type OpenDocument } from './allocation.ts';
import { atMost, type Money } from '../money.ts';
import { signedAmount } from './statement.ts';
import { halfDown } from '../fx/rate.ts';

export const mostParts = 50;
export const partsBytes = 32 * 1024;

export type CodedPart = {
  account: string;
  amount: string;
  tax?: string;
  reason?: string;
  supplyInfo?: string;
  document?: undefined;
};
export type DocumentPart = { document: string; amount: string; account?: undefined; tax?: undefined };
export type Part = CodedPart | DocumentPart;
export type Account = { id: string; code: string; role: string | null; bank: boolean };
export type Side = 'debit' | 'credit';
export type EntryPart = { account: string; side: Side; amount: bigint; currency?: string };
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
  home?: Amounts;
};
export type Amounts = { net: bigint; tax: bigint; gross: bigint };
export type Foreign = {
  currency: string;
  toHome: (amount: bigint) => bigint | undefined;
  carried?: bigint;
  clearing: string;
  result?: string;
  drawn?: Drawn;
};
export type Drawn = { account: string; amount: bigint; value: bigint };

export type Paid = Allocation & { position: number };
export type Coding = {
  lines: EntryPart[];
  rows: TaxRow[];
  paid: Paid[];
  warnings: string[];
  hints: string[];
  carried?: bigint;
  drawn?: Drawn;
};

export type Given = {
  line: { date: Day; amount: bigint; currency: string; bank: string };
  accounts: Account[];
  documents?: OpenDocument[];
  country: Country;
  settings?: Dated;
  foreign?: Foreign;
};

const fields = ['account', 'amount', 'tax', 'reason', 'supplyInfo'];
const documentFields = ['document', 'amount'];

const badParts = () =>
  refused({
    code: 'bad_parts',
    message:
      `the parts are a JSON array of 1 to ${mostParts} objects of texts: account and amount, ` +
      'and tax, reason and supplyInfo, or document and amount',
  });

export function readParts(bytes: Uint8Array): Part[] | Refused {
  if (bytes.length > partsBytes) return badParts();
  let given: unknown;
  try {
    given = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return badParts();
  }
  return partsFrom(given);
}

export function partsFrom(given: unknown): Part[] | Refused {
  if (!Array.isArray(given) || !given.length || given.length > mostParts) return badParts();
  const fit = given.every((part) => {
    if (typeof part !== 'object' || part === null || typeof part.amount !== 'string') return false;
    const [named, allowed] = 'document' in part ? [part.document, documentFields] : [part.account, fields];
    return (
      typeof named === 'string' &&
      Object.entries(part).every(([key, value]) => allowed.includes(key) && typeof value === 'string')
    );
  });
  return fit ? (given as Part[]) : badParts();
}

const sideOf = (value: bigint, moneyIn: Side): Side => (value > 0n ? moneyIn : moneyIn === 'debit' ? 'credit' : 'debit');
const size = (value: bigint) => (value < 0n ? -value : value);

export function entryPart(account: string, value: bigint, moneyIn: Side): EntryPart[] {
  return value ? [{ account, side: sideOf(value, moneyIn), amount: size(value) }] : [];
}

const coded = new Set(['tax', 'gateway_clearing']);

export const nameable = (account: Account) => !accountProblem(account, 'outside', true);

export function accountProblem(account: Account, tax: string | undefined, registered: boolean): string | undefined {
  if (account.bank) return 'a part does not name a bank account: code a transfer to a transit account';
  if (account.role === 'opening_balances') return 'the opening balances account takes no coding';
  const { role } = account;
  if (role && !coded.has(role)) return `the ${role} account moves only with documents`;
  if (role && registered && tax !== 'outside') return `the ${role} account is coded with the code outside`;
}

type Roles = { tax?: Account; taxPending?: Account; receivable?: Account; payable?: Account };

function allocate(
  { kind, tax }: Allocation,
  value: bigint,
  { receivable, payable, ...roles }: Roles,
): EntryPart[] | Refusal {
  const settled = kind === 'invoice' ? receivable : payable;
  const needed = kind === 'invoice' ? 'receivable' : 'payable';
  const missing = !settled ? needed : tax && !roles.tax ? 'tax' : tax && !roles.taxPending ? 'tax_pending' : undefined;
  if (missing) return { code: 'no_role', message: `no account has the role ${missing}: run accounts role first` };
  const due = kind === 'invoice' ? tax : -tax;
  const moved = due ? [...entryPart(roles.taxPending!.id, -due, 'credit'), ...entryPart(roles.tax!.id, due, 'credit')] : [];
  return [...entryPart(settled!.id, value, 'credit'), ...moved];
}

export const asksSupplyInfo = (direction: TaxCode['direction'], taxed: boolean) => direction === 'purchase' && taxed;

function supplyInfo(part: { supplyInfo?: string }, { direction, taxed }: TaxCode, tax: bigint): SupplyInfo | null | undefined {
  const said = part.supplyInfo === 'held' || part.supplyInfo === 'not_held' ? part.supplyInfo : undefined;
  if (asksSupplyInfo(direction, tax !== 0n)) return said;
  if (part.supplyInfo === undefined) return null;
  return said && asksSupplyInfo(direction, taxed) ? null : undefined;
}

type Taxing = { gross: Money; documentGross: Money; date: Day; country: Country; settings: Dated };
type Taxed = { tax: bigint; row: Omit<TaxRow, 'position'> };

export function judgeTax(
  part: { tax?: string; reason?: string; supplyInfo?: string },
  { gross, documentGross, date, country, settings }: Taxing,
): Taxed | { refused: (Refusal & { column: string })[] } {
  const { tax: chosen = '', reason } = part;
  const split = country.tax.split({ code: chosen, reason, gross, documentGross, date }, settings);
  if ('refused' in split) return { refused: split.refused.map((problem) => ({ ...problem, column: 'tax' })) };
  const code = country.tax.codes(settings).find(({ code }) => code === chosen)!;
  const held = supplyInfo(part, code, split.tax);
  if (held === undefined) {
    const message = 'say held or not_held for a purchase with tax, and nothing otherwise';
    return { refused: [{ column: 'supplyInfo', code: 'supply_info', message }] };
  }
  const { direction } = code;
  const booked = direction === 'purchase' ? -1n : 1n;
  const amounts = { net: booked * split.net, tax: booked * split.tax, gross: booked * split.gross };
  return { tax: split.tax, row: { direction, code: chosen, reason: reason ?? null, ...amounts, supplyInfo: held } };
}

function inForeign({ net, tax, gross }: Amounts, foreignGross: bigint): Amounts & { home: Amounts } {
  const share = gross ? halfDown(size(foreignGross) * size(tax), size(gross)) : 0n;
  const signed = tax < 0n ? -share : share;
  return { net: foreignGross - signed, tax: signed, gross: foreignGross, home: { net, tax, gross } };
}

export function judgeCoding(parts: Part[], given: Given): Coding | Refused {
  const { line, accounts, documents = [], country, settings, foreign } = given;
  const toHome: Foreign['toHome'] = foreign?.toHome ?? ((amount) => amount);
  const homeCurrency = foreign?.currency ?? line.currency;
  const problems: Refusal[] = [];
  const rows: TaxRow[] = [];
  const lines: EntryPart[] = foreign ? [] : entryPart(line.bank, line.amount, 'debit');
  const warnings: string[] = [];
  const known = new Map(accounts.map((account) => [account.code, account]));
  const holding = (role: string) => accounts.find((account) => account.role === role);
  const taxAccount = holding('tax');
  const roles = {
    tax: taxAccount,
    taxPending: holding('tax_pending'),
    receivable: holding('receivable'),
    payable: holding('payable'),
  };
  const open = new Map(documents.map((document) => [document.id, document]));
  const paid: Paid[] = [];
  const saleCodes = new Set(
    settings && country.tax.codes(settings).filter(({ direction }) => direction === 'sale').map(({ code }) => code),
  );
  const sold = parts.reduce(
    (sum, part) => (saleCodes.has(part.tax ?? '') ? sum + size(signedAmount(part.amount, line.currency) ?? 0n) : sum),
    0n,
  );
  if (!line.amount) return refused({ code: 'no_amount', message: 'a line of zero moved no money, so it takes no coding' });
  let total = 0n;
  let converted = 0n;
  let valued = 0n;
  let drawn: Drawn | undefined;
  for (const [index, part] of parts.entries()) {
    const position = index + 1;
    const bad = (column: string, code: string, message: string) => problems.push({ code, row: position, column, message });
    if (part.document !== undefined && foreign) {
      bad('document', 'not-built', 'paying a document from a foreign currency account is not built yet');
      continue;
    }
    if (part.document !== undefined) {
      const value = signedAmount(part.amount, line.currency);
      const document = open.get(part.document.toLowerCase());
      if (!value) bad('amount', 'bad_amount', 'an amount is not zero: a sign if any, then digits with the decimals of the currency');
      else total += value;
      if (!document) bad('document', 'unknown_document', 'there is no open item with this id');
      if (!value || !document) continue;
      if (paid.some((earlier) => earlier.document === document.id)) {
        bad('document', 'twice', 'one part pays a document: add its amounts up');
        continue;
      }
      const allocation = judgeAllocation(value, document, {
        currency: line.currency,
        country,
        registered: settings !== undefined,
      });
      if ('refused' in allocation) {
        for (const { code, message } of allocation.refused) bad('document', code, message);
        continue;
      }
      const moved = allocate(allocation, value, roles);
      if (!Array.isArray(moved)) {
        bad('document', moved.code, moved.message);
        continue;
      }
      lines.push(...moved);
      warnings.push(...allocation.warnings.map((warning) => `part ${position}: ${warning}`));
      paid.push({ ...allocation, position });
      continue;
    }
    const account = known.get(part.account);
    const amount = signedAmount(part.amount, line.currency);
    if (!account) bad('account', 'unknown_account', 'no account has this code');
    const unfit = account && accountProblem(account, part.tax, settings !== undefined);
    if (unfit) bad('account', 'account', unfit);
    const taking = !drawn && account?.id === foreign?.drawn?.account && amount === foreign?.drawn?.amount;
    const fromGateway = taking ? foreign?.drawn : undefined;
    if (foreign && account?.role === 'gateway_clearing' && !fromGateway) {
      const message = 'only one part takes foreign money out of a gateway clearing account, and none puts it in yet';
      bad('account', 'not-built', message);
    }
    if (!amount) {
      bad('amount', 'bad_amount', `an amount is not zero: a sign if any, then digits with the decimals of the currency, ${atMost(line.currency)}`);
      continue;
    }
    total += amount;
    const before = fromGateway ? 0n : toHome(converted);
    if (!fromGateway) converted += amount;
    const after = fromGateway ? fromGateway.value : toHome(converted);
    const soldValue = toHome(sold);
    if (before === undefined || after === undefined || soldValue === undefined) {
      bad('amount', 'too_large', 'the home value of the amount is too large');
      continue;
    }
    const value = after - before;
    valued += value;
    let tax = 0n;
    if (settings) {
      if (part.tax === undefined) {
        bad('tax', 'tax_code', 'a tax code is always chosen');
        continue;
      }
      const money = { minor: value, currency: homeCurrency };
      const documentGross = { ...money, minor: soldValue };
      const taxed = judgeTax(part, { gross: money, documentGross, date: line.date, country, settings });
      if ('refused' in taxed) {
        for (const { column, code, message } of taxed.refused) bad(column, code, message);
        continue;
      }
      if (taxed.row.supplyInfo === 'not_held') {
        warnings.push(`part ${position}: the tax is not claimed until the supply information is held`);
      }
      tax = taxed.tax;
      const booked = foreign ? inForeign(taxed.row, taxed.row.direction === 'purchase' ? -amount : amount) : {};
      rows.push({ position, ...taxed.row, ...booked });
    } else if (part.tax !== undefined || part.reason !== undefined || part.supplyInfo !== undefined) {
      bad('tax', 'not-registered', 'not registered for tax on this date, so no tax code applies');
    }
    if (tax && !taxAccount) bad('tax', 'no_tax_account', 'no account has the role tax: run accounts role first');
    if (!account) continue;
    if (fromGateway) {
      drawn = fromGateway;
      continue;
    }
    lines.push(...entryPart(account.id, value - tax, 'credit'));
    if (taxAccount) lines.push(...entryPart(taxAccount.id, tax, 'credit'));
  }
  if (!problems.length && total !== line.amount) {
    problems.push({ code: 'sum', message: 'the parts do not add up to the amount of the line' });
  }
  if (problems.length) return refused(...problems);
  const share = drawn && line.amount < drawn.amount ? halfDown(drawn.value * line.amount, drawn.amount) : undefined;
  const carried = foreign && (foreign.carried ?? share ?? valued);
  if (foreign && carried !== undefined) {
    const { clearing, result, currency } = foreign;
    const difference = carried - valued;
    if (difference && !result) {
      return refused({ code: 'no_role', message: 'no account has the role fx_result: run accounts role first' });
    }
    const money = [
      ...entryPart(line.bank, line.amount, 'debit'),
      ...(drawn ? entryPart(drawn.account, drawn.amount, 'credit') : []),
      ...entryPart(clearing, line.amount - (drawn?.amount ?? 0n), 'credit'),
    ];
    const passed = carried - (drawn?.value ?? 0n);
    const home = [...entryPart(clearing, passed, 'debit'), ...lines, ...entryPart(result!, difference, 'credit')];
    lines.splice(0, lines.length, ...money.map((each) => ({ ...each, currency: line.currency })));
    lines.push(...home.map((each) => ({ ...each, currency })));
  }
  const sales = rows.some((row) => row.direction === 'sale' && row.gross > 0n);
  const hint = "a gateway payout or a customer's payment of an invoice goes to a clearing account with the code outside, not to sales";
  return { lines, rows, paid, warnings, hints: sales ? [hint] : [], carried, drawn };
}
