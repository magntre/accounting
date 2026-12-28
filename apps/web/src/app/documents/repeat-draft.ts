import type { BillDraftLine, BillRepeatFields } from '../../../../../libs/api/src/routes.ts';
import { formatFigure } from '../../../../../libs/web/src/format.ts';
import { typedAmount } from '../bank/parts-draft.ts';
import { nilCodes } from '../tax/nz-boxes.ts';
import type { JournalChoices } from '../journals/journals-api.ts';
import type { DocumentDetail } from './documents-api.ts';

export type LineText = {
  readonly key: number;
  readonly description: string;
  readonly account: string;
  readonly taxCode: string;
  readonly taxReason?: string;
  readonly amount: string;
  readonly tax: string | null;
  readonly supplyInfo?: string;
  readonly worth?: string;
};

export type RepeatText = {
  readonly supplier: string;
  readonly reference: string;
  readonly note: string;
  readonly currency: string;
  readonly everyMonths: string;
  readonly day: string;
  readonly first: string;
  readonly last: string;
  readonly dueDays: string;
  readonly lines: readonly LineText[];
};

export type Choices = Pick<JournalChoices, 'registered' | 'accounts' | 'taxCodes'>;

const bought = new Set(['expense', 'asset']);

const sold = new Set(['income']);

export const taxed = (code: string) => code !== '' && !nilCodes.includes(code);

export const needsReason = (taxCodes: Choices['taxCodes'], chosen: string) => taxCodes.some(({ code, reasons }) => code === chosen && reasons.length > 0);

export function accountGroups(accounts: Choices['accounts'], selling = false) {
  const first = selling ? sold : bought;
  return [
    { label: selling ? 'Income' : 'Costs and assets', accounts: accounts.filter(({ type }) => first.has(type)) },
    { label: 'Other accounts', accounts: accounts.filter(({ type }) => !first.has(type)) },
  ].filter((group) => group.accounts.length);
}

const choicesWithout =
  (other: 'sale' | 'purchase') =>
  ({ registered, accounts, taxCodes }: JournalChoices): Choices => ({
    registered,
    accounts: accounts.filter(({ role }) => !role || role === 'sales'),
    taxCodes: taxCodes.filter(({ direction }) => direction !== other),
  });

export const forBills = choicesWithout('sale');

export const forSales = choicesWithout('purchase');

export const emptyLine = (key: number): LineText => ({ key, description: '', account: '', taxCode: '', amount: '', tax: null });

export const emptyText = (currency: string): RepeatText => ({ supplier: '', reference: '', note: '', currency, everyMonths: '1', day: '', first: '', last: '', dueDays: '', lines: [emptyLine(1)] });

export const changedLine = (line: LineText, change: Partial<LineText>): LineText => ({ ...line, ...('taxCode' in change && line.taxReason && { taxReason: '' }), ...change, ...('amount' in change || 'taxCode' in change ? { tax: null } : {}) });

export const withFirst = (text: RepeatText, first: string): RepeatText => ({ ...text, first, day: text.day || (first ? String(Number(first.slice(8))) : '') });

export function fromRepeat(repeat: BillRepeatFields, decimals: number): RepeatText {
  const { supplier, reference, note, currency, everyMonths, day, first, last, dueDays, lines } = repeat;
  return {
    supplier: supplier ?? '',
    reference: reference ?? '',
    note: note ?? '',
    currency: currency ?? '',
    everyMonths: String(everyMonths),
    day: String(day),
    first,
    last: last ?? '',
    dueDays: dueDays === null ? '' : String(dueDays),
    lines: lines.map((line, index) => ({
      key: index + 1,
      description: line.description ?? '',
      account: line.account ?? '',
      taxCode: line.taxCode ?? '',
      amount: line.amount === null ? '' : formatFigure(line.amount, decimals),
      tax: line.tax,
    })),
  };
}

function monthAfter(date: string, months: number): string {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const length = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, length))).toISOString().slice(0, 10);
}

export function fromBill(bill: DocumentDetail, decimals: number, today: string): RepeatText {
  let months = 1;
  while (monthAfter(bill.date, months) < today) months += 1;
  const days = bill.dueDate === null ? -1 : (Date.parse(bill.dueDate) - Date.parse(bill.date)) / 86_400_000;
  return {
    ...emptyText(bill.currency),
    supplier: bill.party,
    reference: bill.reference ?? '',
    note: bill.note ?? '',
    day: String(Number(bill.date.slice(8))),
    first: monthAfter(bill.date, months),
    dueDays: days >= 0 && days <= 365 ? String(days) : '',
    lines: bill.lines.map((line, index) => ({
      key: index + 1,
      description: line.description ?? '',
      account: line.account.code,
      taxCode: line.taxCode ?? '',
      amount: formatFigure(line.gross.amount, decimals),
      tax: null,
    })),
  };
}

const wholeIn = (text: string, least: number, most: number) => (/^\d{1,3}$/.test(text.trim()) && Number(text) >= least && Number(text) <= most ? Number(text) : undefined);

export const mostMinor = 10n ** 15n;

export function linesFrom(typed: readonly LineText[], choices: Choices, decimals: number): BillDraftLine[] | string {
  const lines: BillDraftLine[] = [];
  for (const [index, line] of typed.entries()) {
    const at = `Line ${index + 1}:`;
    if (!choices.accounts.some(({ code }) => code === line.account)) return `${at} choose an account.`;
    if (choices.registered && !choices.taxCodes.some(({ code }) => code === line.taxCode)) return `${at} choose a GST code.`;
    const amount = typedAmount(line.amount, decimals);
    if (!amount || amount >= mostMinor || amount <= -mostMinor) return `${at} write an amount that is not zero, with no more decimals than the currency has.`;
    lines.push({ description: line.description.trim() || null, account: line.account, amount: String(amount), ...(choices.registered ? { taxCode: line.taxCode, tax: line.tax } : { taxCode: null, tax: null }) });
  }
  return lines;
}

export function fieldsFrom(text: RepeatText, choices: Choices, decimals: number): BillRepeatFields | string {
  const supplier = text.supplier.trim();
  if (!supplier) return 'Say who the supplier is.';
  const lines = linesFrom(text.lines, choices, decimals);
  if (typeof lines === 'string') return lines;
  const everyMonths = wholeIn(text.everyMonths, 1, 120);
  if (everyMonths === undefined) return 'Every how many months: a whole number from 1 to 120.';
  if (!text.first) return 'Say the date of the first one.';
  const day = wholeIn(text.day, 1, 31);
  if (day === undefined) return 'Day of the month: a whole number from 1 to 31.';
  if (text.last && text.last < text.first) return 'The last date is before the first.';
  const dueDays = text.dueDays.trim() ? wholeIn(text.dueDays, 0, 365) : null;
  if (dueDays === undefined) return 'Days to pay: a whole number from 0 to 365, or nothing.';
  return { supplier, currency: text.currency, reference: text.reference.trim() || null, note: text.note.trim() || null, lines, day, everyMonths, first: text.first, last: text.last || null, dueDays };
}
