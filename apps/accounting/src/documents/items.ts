import type { Country } from '../countries/country.ts';
import type { Day, TaxCode, TaxSettings } from '../countries/tax.ts';
import type { CsvRow } from '../csv.ts';
import { isDate } from '../dates.ts';
import { atMost, formatAmount } from '../money.ts';
import { signedAmount } from '../bank/statement.ts';
import { asksSupplyInfo, type SupplyInfo } from '../bank/parts.ts';
import { refused, type Refusal, type Refused } from '../refusal.ts';

export const openItemsFile = {
  header: ['kind', 'number', 'party', 'date', 'account', 'code', 'gross', 'tax', 'supply_info'],
  optional: ['due_date'],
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
};
export type Item = { row: number; kind: Kind; number: string; party: string; date: Day; dueDate: Day | null; lines: ItemLine[] };
export type Account = { id: string; code: string; role: string | null; bank: boolean };
export type Context = {
  currency: string;
  openingDate: Day;
  accounts: Account[];
  country: Country;
  settingsAt: (day: Day) => TaxSettings | Refused | undefined;
};
export type Totals = { receivable: bigint; payable: bigint; taxPending: bigint };

const size = (value: bigint) => (value < 0n ? -value : value);
const plain = (text: string, longest: number) => new RegExp(`^\\P{Cc}{1,${longest}}$`, 'u').test(text);
const sides: Record<Kind, TaxCode['direction']> = { invoice: 'sale', bill: 'purchase' };

type Read = { row: number; kind: Kind; number: string; party: string; date: Day; fields: CsvRow['fields']; gross: bigint };
type Report = (column: string, code: string, message: string) => void;

function readRow({ row, fields }: CsvRow, { currency, openingDate }: Context, bad: Report): Read | undefined {
  const { kind, date } = fields;
  const [number, party] = [fields.number.trim(), fields.party.trim()];
  const gross = signedAmount(fields.gross, currency);
  if (kind !== 'invoice' && kind !== 'bill') bad('kind', 'kind', 'the kind is invoice or bill');
  if (!plain(number, 50)) bad('number', 'number', 'a number is 1 to 50 characters');
  if (!plain(party, 200)) bad('party', 'party', 'a party is 1 to 200 characters');
  if (!isDate(date) || date > openingDate) {
    bad('date', 'bad_date', `a date is written YYYY-MM-DD and is not after the opening date ${openingDate}`);
  }
  if (fields.due_date && (!isDate(fields.due_date) || fields.due_date < date)) {
    bad('due_date', 'bad_date', 'a due date is empty, or written YYYY-MM-DD and not before the date');
  }
  if (!gross) bad('gross', 'bad_amount', `an amount is not zero: a sign if any, then digits with the decimals of the currency, ${atMost(currency)}`);
  if ((kind !== 'invoice' && kind !== 'bill') || !gross) return undefined;
  return { row, kind, number, party, date, fields, gross };
}

function judgeSupplyInfo({ kind, fields }: Read, tax: bigint, bad: Report): SupplyInfo | null | undefined {
  const given = fields.supply_info;
  if (!asksSupplyInfo(sides[kind], tax !== 0n)) {
    return given ? void bad('supply_info', 'supply_info', 'only a bill line with tax says held or not_held') : null;
  }
  if (given === 'held' || given === 'not_held') return given;
  return void bad('supply_info', 'supply_info', 'a bill line with tax says held or not_held: is its tax invoice held?');
}

type Amounts = Omit<ItemLine, 'account' | 'supplyInfo'>;

function judgeTax(read: Read, documentGross: bigint, context: Context, bad: Report): Amounts | undefined {
  const { fields, gross, date, kind } = read;
  const { currency, country } = context;
  const tax = fields.tax.trim() ? signedAmount(fields.tax, currency) : 0n;
  if (tax === undefined) return void bad('tax', 'bad_amount', `an amount is digits with the decimals of the currency, ${atMost(currency)}`);
  const settings = context.settingsAt(date);
  if (settings && 'refused' in settings) return void bad('date', settings.refused[0].code, settings.refused[0].message);
  if (!settings) {
    if (!fields.code && !tax) return { code: null, direction: null, net: gross, tax, gross };
    return void bad('code', 'not-registered', 'not registered for tax on this date, so leave code and tax empty');
  }
  const found = country.tax.codes(settings).find(({ code }) => code === fields.code);
  if (!found || (found.direction !== 'none' && found.direction !== sides[kind])) {
    return void bad('code', 'tax_code', `a ${kind} takes a tax code of a ${sides[kind]} or of neither side`);
  }
  const money = { minor: gross, currency };
  const computed = country.tax.split(
    { code: found.code, reason: found.reasons[0], gross: money, documentGross: { ...money, minor: documentGross }, date },
    settings,
  );
  if ('refused' in computed) return void bad('code', computed.refused[0].code, computed.refused[0].message);
  const fits = computed.tax
    ? tax !== 0n && (tax > 0n) === (gross > 0n) && size(tax) <= size(gross) && size(tax - computed.tax) <= leewayFor(computed.tax)
    : !tax;
  if (!fits) {
    const message = computed.tax
      ? `this code takes the document's tax, within ${formatAmount(leewayFor(computed.tax), currency)} of ${formatAmount(computed.tax, currency)}`
      : 'this code takes no tax';
    return void bad('tax', 'tax_amount', message);
  }
  return { code: found.code, direction: found.direction, net: gross - tax, tax, gross };
}

export function judgeItems(rows: CsvRow[], context: Context): Item[] | Refused {
  const problems: Refusal[] = [];
  const report = (row: number): Report => (column, code, message) => problems.push({ code, row, column, message });
  const accounts = new Map(context.accounts.map((account) => [account.code, account]));
  const keyOf = ({ kind, number, party }: Read) => JSON.stringify([kind, party, number]);
  const reads = rows.flatMap((row) => readRow(row, context, report(row.row)) ?? []);
  const totals = new Map<string, bigint>();
  for (const read of reads) totals.set(keyOf(read), (totals.get(keyOf(read)) ?? 0n) + read.gross);
  const items = new Map<string, Item>();
  for (const read of reads) {
    const { row, kind, number, party, date, fields } = read;
    const bad = report(row);
    const account = accounts.get(fields.account);
    if (!account || account.bank || account.role) {
      bad('account', 'account', 'the account is a known code, not of a bank account and without a role');
    }
    const amounts = judgeTax(read, totals.get(keyOf(read))!, context, bad);
    const supplyInfo = amounts && judgeSupplyInfo(read, amounts.tax, bad);
    const item = items.get(keyOf(read)) ?? { row, kind, number, party, date, dueDate: fields.due_date || null, lines: [] };
    items.set(keyOf(read), item);
    if (item.date !== date) bad('date', 'two_dates', `the rows of one ${kind} have one date`);
    if (item.dueDate !== (fields.due_date || null)) bad('due_date', 'two_dates', `the rows of one ${kind} have one due date`);
    if (account && amounts && supplyInfo !== undefined) item.lines.push({ account: account.id, ...amounts, supplyInfo });
  }
  for (const [key, total] of totals) {
    if (total <= 0n) report(items.get(key)!.row)('gross', 'total', 'a document totals more than zero');
  }
  if (!rows.length) problems.push({ code: 'nothing', message: 'the file has no rows' });
  return problems.length ? refused(...problems) : [...items.values()];
}

export function totalsOf(items: Item[]): Totals {
  const totals = { receivable: 0n, payable: 0n, taxPending: 0n };
  for (const { kind, lines } of items) {
    for (const { gross, tax } of lines) {
      totals[kind === 'invoice' ? 'receivable' : 'payable'] += gross;
      totals.taxPending += kind === 'invoice' ? tax : -tax;
    }
  }
  return totals;
}
