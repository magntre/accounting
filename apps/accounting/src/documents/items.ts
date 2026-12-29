import type { Country } from '../countries/country.ts';
import type { Day, TaxCode, TaxSettings } from '../countries/tax.ts';
import type { CsvRow } from '../csv.ts';
import { isDate } from '../dates.ts';
import { carriedIn, type BookedOpening } from '../books/opening-balances.ts';
import { atMost, foreignCurrencies, formatAmount } from '../money.ts';
import { signedAmount } from '../bank/statement.ts';
import { asksSupplyInfo, type SupplyInfo } from '../bank/parts.ts';
import { refused, type Refusal, type Refused } from '../refusal.ts';
import { accountCode, notInUse } from '../books/not-in-use.ts';

export const openItemsFile = {
  header: ['kind', 'number', 'party', 'date', 'account', 'code', 'gross', 'tax', 'supply_info'],
  optional: ['due_date', 'currency', 'home_value'],
  maxBytes: 256 * 1024,
  maxRows: 1000,
};

const taxLeeway = 100n;
const leewayFor = (computed: bigint) => {
  const share = size(computed) / 100n + 1n;
  return share < taxLeeway ? share : taxLeeway;
};

export type Kind = 'invoice' | 'bill';
export type ItemLine = {
  account: string;
  code: string | null;
  direction: TaxCode['direction'] | null;
  net: bigint;
  tax: bigint;
  gross: bigint;
  supplyInfo: SupplyInfo | null;
  home?: { net: bigint; tax: bigint; gross: bigint };
};
export type Item = {
  row: number;
  kind: Kind;
  number: string;
  party: string;
  date: Day;
  dueDate: Day | null;
  currency?: string;
  lines: ItemLine[];
};
export type Account = { id: string; code: string; role: string | null; bank: boolean; stopped?: boolean };
export type Context = {
  currency: string;
  openingDate: Day;
  accounts: Account[];
  country: Country;
  settingsAt: (day: Day) => TaxSettings | Refused | undefined;
};
type Owed = { receivable: bigint; payable: bigint };
export type ForeignTotals = Owed & { currency: string; receivableHome: bigint; payableHome: bigint };
export type Totals = Owed & { taxPending: bigint; foreign: ForeignTotals[] };

const size = (value: bigint) => (value < 0n ? -value : value);
const plain = (text: string, longest: number) => new RegExp(`^\\P{Cc}{1,${longest}}$`, 'u').test(text);
const sides: Record<Kind, TaxCode['direction']> = { invoice: 'sale', bill: 'purchase' };

type Read = {
  row: number;
  kind: Kind;
  number: string;
  party: string;
  date: Day;
  fields: CsvRow['fields'];
  currency: string;
  gross: bigint;
  value?: bigint;
};
type Report = (column: string, code: string, message: string, value?: string) => void;

function readRow({ row, fields }: CsvRow, { currency, openingDate }: Context, bad: Report): Read | undefined {
  const { kind, date } = fields;
  const [number, party] = [fields.number.trim(), fields.party.trim()];
  const own = fields.currency?.trim() || currency;
  const foreign = own !== currency;
  const unknown = foreign && !foreignCurrencies.includes(own);
  if (unknown) {
    bad('currency', 'currency', `write ${currency}, ${foreignCurrencies.join(' or ')} as the currency, or leave it empty for ${currency}`);
  }
  const gross = signedAmount(fields.gross, unknown ? currency : own);
  const value = foreign ? signedAmount(fields.home_value ?? '', currency) : undefined;
  const unvalued = foreign && (!value || (gross !== undefined && value > 0n !== gross > 0n));
  if (unvalued && gross) {
    bad('home_value', 'bad_amount', `the value in ${currency} from the old books is needed, with the sign of gross`);
  }
  if (!foreign && fields.home_value) bad('home_value', 'bad_amount', 'home_value is for a row in another currency');
  if (kind !== 'invoice' && kind !== 'bill') bad('kind', 'kind', 'the kind is invoice or bill');
  if (!plain(number, 50)) bad('number', 'number', 'a number is 1 to 50 characters');
  if (!plain(party, 200)) bad('party', 'party', 'a party is 1 to 200 characters');
  if (!isDate(date) || date > openingDate) {
    bad('date', 'bad_date', `a date is written YYYY-MM-DD and is not after the opening date ${openingDate}`);
  }
  if (fields.due_date && (!isDate(fields.due_date) || fields.due_date < date)) {
    bad('due_date', 'bad_date', 'a due date is empty, or written YYYY-MM-DD and not before the date');
  }
  if (!gross) bad('gross', 'bad_amount', `an amount is not zero: a sign if any, then digits with the decimals of the currency, ${atMost(own)}`);
  if ((kind !== 'invoice' && kind !== 'bill') || !gross || unvalued || unknown) return undefined;
  return { row, kind, number, party, date, fields, currency: own, gross, value };
}

const onInvoiceBasis = ({ openingDate, settingsAt }: Context) => {
  const settings = settingsAt(openingDate);
  return !!settings && !('refused' in settings) && settings.basis === 'invoice';
};

function judgeSupplyInfo({ kind, fields }: Read, tax: bigint, context: Context, bad: Report): SupplyInfo | null | undefined {
  const given = fields.supply_info;
  if (!asksSupplyInfo(sides[kind], tax !== 0n)) {
    return given ? void bad('supply_info', 'supply_info', 'only a bill line with tax says held or not_held') : null;
  }
  if (given === 'not_held' && onInvoiceBasis(context)) {
    return void bad('supply_info', 'not-built', 'on the invoice basis a bill whose tax invoice is not held cannot be carried in yet');
  }
  if (given === 'held' || given === 'not_held') return given;
  return void bad('supply_info', 'supply_info', 'a bill line with tax says held or not_held: is its tax invoice held?');
}

type Amounts = Omit<ItemLine, 'account' | 'supplyInfo'>;

function shareOf(value: bigint, part: bigint, whole: bigint): bigint {
  const share = (size(value) * size(part) * 2n + size(whole)) / (size(whole) * 2n);
  return part < 0n ? -share : share;
}

function judgeTax(read: Read, documentGross: bigint, context: Context, bad: Report): Amounts | undefined {
  const { fields, gross, date, kind, currency, value } = read;
  const { country } = context;
  const tax = fields.tax.trim() ? signedAmount(fields.tax, currency) : 0n;
  if (tax === undefined) return void bad('tax', 'bad_amount', `an amount is digits with the decimals of the currency, ${atMost(currency)}`);
  const home = (taxed: bigint) =>
    value === undefined ? {} : { home: { net: value - shareOf(value, taxed, gross), tax: shareOf(value, taxed, gross), gross: value } };
  if (!isDate(date)) return undefined;
  const settings = context.settingsAt(date);
  if (settings && 'refused' in settings) return void bad('date', settings.refused[0].code, settings.refused[0].message);
  if (!settings) {
    if (!fields.code && !tax) return { code: null, direction: null, net: gross, tax, gross, ...home(tax) };
    return void bad('code', 'not-registered', 'not registered for tax on this date, so leave code and tax empty');
  }
  const fitting = country.tax.codes(settings).filter(({ direction }) => direction === 'none' || direction === sides[kind]);
  const found = fitting.find(({ code }) => code === fields.code);
  if (!found) {
    const codes = fitting.map(({ code }) => code).join(' ');
    return void bad('code', 'tax_code', `the tax codes of this kind of document are: ${codes}`, codes);
  }
  const money = { minor: value ?? gross, currency: context.currency };
  const computed = country.tax.split(
    { code: found.code, reason: found.reasons[0], gross: money, documentGross: { ...money, minor: documentGross }, date },
    settings,
  );
  if ('refused' in computed) return void bad('code', computed.refused[0].code, computed.refused[0].message);
  const compared = value === undefined ? tax : shareOf(value, tax, gross);
  const fits = computed.tax
    ? tax !== 0n && (tax > 0n) === (gross > 0n) && size(tax) <= size(gross) && size(compared - computed.tax) <= leewayFor(computed.tax)
    : !tax;
  const above = computed.tax && (compared > 0n) === (computed.tax > 0n) && size(compared) > size(computed.tax) + leewayFor(computed.tax);
  if (!fits) {
    const message = computed.tax
      ? `this code takes the document's tax, within ${formatAmount(leewayFor(computed.tax), context.currency)} of ${formatAmount(computed.tax, context.currency)}`
      : 'this code takes no tax';
    return void (above ? bad('tax', 'tax_above', `${message}: give the tax in what is still unpaid`) : bad('tax', 'tax_amount', message));
  }
  return { code: found.code, direction: found.direction, net: gross - tax, tax, gross, ...home(tax) };
}

export const documentLineAccount = 'the account is a known code, not of a bank account and without a role other than sales';

export const takesDocumentLines = ({ bank, role, stopped }: Account) => !stopped && !bank && (!role || role === 'sales');

export const documentLineProblem = (account: Account | undefined) =>
  account?.stopped ? notInUse : !account || !takesDocumentLines(account) ? documentLineAccount : undefined;

export function judgeItems(rows: CsvRow[], context: Context): Item[] | Refused {
  const problems: Refusal[] = [];
  const report = (row: number): Report => (column, code, message, value) => problems.push({ code, row, column, message, ...(value && { value }) });
  const accounts = new Map(context.accounts.map((account) => [account.code, account]));
  const keyOf = ({ kind, number, party }: Read) => JSON.stringify([kind, party, number]);
  const reads = rows.flatMap((row) => readRow(row, context, report(row.row)) ?? []);
  const totals = new Map<string, bigint>();
  const inOwn = new Map<string, { sum: bigint; currencies: Set<string>; below?: number }>();
  for (const read of reads) {
    const key = keyOf(read);
    totals.set(key, (totals.get(key) ?? 0n) + (read.value ?? read.gross));
    const own = inOwn.get(key) ?? { sum: 0n, currencies: new Set<string>() };
    own.sum += read.gross;
    own.currencies.add(read.currency);
    if (read.gross < 0n) own.below ??= read.row;
    inOwn.set(key, own);
  }
  const items = new Map<string, Item>();
  for (const read of reads) {
    const { row, kind, number, party, date, fields } = read;
    const bad = report(row);
    const account = accounts.get(fields.account);
    const unfit = documentLineProblem(account);
    if (unfit) bad('account', accountCode(unfit), unfit);
    const amounts = judgeTax(read, totals.get(keyOf(read))!, context, bad);
    const supplyInfo = amounts && judgeSupplyInfo(read, amounts.tax, context, bad);
    const currency = read.value === undefined ? undefined : read.currency;
    const item = items.get(keyOf(read)) ?? { row, kind, number, party, date, dueDate: fields.due_date || null, ...(currency && { currency }), lines: [] };
    items.set(keyOf(read), item);
    if (item.currency !== currency) bad('currency', 'two_currencies', `the rows of one ${kind} have one currency`);
    if (item.date !== date) bad('date', 'two_dates', `the rows of one ${kind} have one date`);
    if (item.dueDate !== (fields.due_date || null)) bad('due_date', 'two_dates', `the rows of one ${kind} have one due date`);
    if (account && amounts && supplyInfo !== undefined) item.lines.push({ account: account.id, ...amounts, supplyInfo });
  }
  for (const [key, total] of totals) {
    if (total > 0n) continue;
    const { row, kind, party } = items.get(key)!;
    const { sum, currencies, below } = inOwn.get(key)!;
    if (!total || currencies.size > 1 || sum >= 0n) {
      report(row)('gross', 'total', 'a document totals more than zero');
      continue;
    }
    const [currency] = currencies;
    const size = formatAmount(-sum, currency!);
    const amount = currency === context.currency ? size : `${size} ${currency}`;
    report(below!)('gross', 'credit', 'a document that totals less than zero is a credit, which cannot be carried in yet', [kind, amount, party].join('\t'));
  }
  if (!rows.length) problems.push({ code: 'nothing', message: 'the file has no rows' });
  return problems.length ? refused(...problems) : [...items.values()];
}

const noneOwed = { receivable: 0n, payable: 0n };
const noneForeign = { ...noneOwed, receivableHome: 0n, payableHome: 0n };
const byCurrency = (totals: Map<string, ForeignTotals>) => [...totals.values()].sort((a, b) => a.currency.localeCompare(b.currency));

export type Summed = Pick<Item, 'kind' | 'currency'> & { lines: Pick<ItemLine, 'gross' | 'tax' | 'home'>[] };

export function totalsOf(items: Summed[]): Totals {
  const owed = { ...noneOwed };
  let taxPending = 0n;
  const foreign = new Map<string, ForeignTotals>();
  for (const { kind, currency, lines } of items) {
    const side = kind === 'invoice' ? 'receivable' : 'payable';
    for (const { gross, tax, home } of lines) {
      taxPending += kind === 'invoice' ? (home?.tax ?? tax) : -(home?.tax ?? tax);
      if (!currency) {
        owed[side] += gross;
        continue;
      }
      const total = foreign.get(currency) ?? { currency, ...noneForeign };
      total[side] += gross;
      total[`${side}Home`] += home!.gross;
      foreign.set(currency, total);
    }
  }
  return { ...owed, taxPending, foreign: byCurrency(foreign) };
}

export function openingTotals(lines: BookedOpening[], home: string): Totals {
  const debit = (rows: BookedOpening[], role: string) =>
    rows.reduce((sum, line) => (line.role !== role ? sum : line.side === 'debit' ? sum + line.amount : sum - line.amount), 0n);
  const inHome = lines.filter(({ currency }) => currency === home);
  const foreign = new Map<string, ForeignTotals>();
  for (const { role, currency, amount, pairHome } of carriedIn(lines, home)) {
    if (role !== 'receivable' && role !== 'payable') continue;
    const total = foreign.get(currency) ?? { currency, ...noneForeign };
    total[role] += amount;
    total[`${role}Home`] += pairHome;
    foreign.set(currency, total);
  }
  return {
    receivable: debit(inHome, 'receivable'),
    payable: -debit(inHome, 'payable'),
    taxPending: -debit(inHome, 'tax_pending'),
    foreign: byCurrency(foreign),
  };
}
