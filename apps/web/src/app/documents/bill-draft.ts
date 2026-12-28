import { nilCodes } from '../tax/nz-boxes.ts';
import type { BillDraft, BillDraftFields, BillDraftLine, InvoiceDraftLine } from '../../../../../libs/api/src/routes.ts';
import { formatFigure } from '../../../../../libs/web/src/format.ts';
import { typedAmount } from '../bank/parts-draft.ts';
import { emptyLine, mostMinor, type Choices, type LineText } from './repeat-draft.ts';

export const chargesGst = (lines: readonly { readonly taxCode: string | null }[]) => lines.some(({ taxCode }) => taxCode !== null && !nilCodes.includes(taxCode));

export type BillText = {
  readonly supplier: string;
  readonly number: string;
  readonly date: string;
  readonly dueDate: string;
  readonly currency: string;
  readonly reference: string;
  readonly note: string;
  readonly lines: readonly LineText[];
};

export const emptyBill = (currency: string): BillText => ({ supplier: '', number: '', date: '', dueDate: '', currency, reference: '', note: '', lines: [emptyLine(1)] });

export const currenciesFor = (home: string): readonly string[] => [home, ...['USD', 'EUR'].filter((currency) => currency !== home)];

export function textOf(draft: Omit<BillDraft, 'lines'> & { lines: readonly InvoiceDraftLine[] }, home: string, decimals: number): BillText {
  return {
    supplier: draft.supplier ?? '',
    number: draft.number ?? '',
    date: draft.date ?? '',
    dueDate: draft.dueDate ?? '',
    currency: draft.currency ?? home,
    reference: draft.reference ?? '',
    note: draft.note ?? '',
    lines: draft.lines.length
      ? draft.lines.map((line, index) => ({
          key: index + 1,
          description: line.description ?? '',
          account: line.account ?? '',
          taxCode: line.taxCode ?? '',
          ...(line.taxReason && { taxReason: line.taxReason }),
          amount: line.amount === null ? '' : formatFigure(line.amount, decimals),
          tax: line.tax,
        }))
      : [emptyLine(1)],
  };
}

const noNewZealandTax = ['outside', 'zero_purchase'];

export function codesFor(choices: Choices, foreign: boolean): Choices {
  if (!foreign) return choices;
  const rank = ({ code }: { code: string }) => (noNewZealandTax.includes(code) ? noNewZealandTax.indexOf(code) : noNewZealandTax.length);
  return { ...choices, taxCodes: [...choices.taxCodes].sort((a, b) => rank(a) - rank(b)) };
}

export function typedTotal(lines: readonly LineText[], decimals: number): string {
  let total = 0n;
  for (const { amount } of lines) {
    if (!amount.trim()) continue;
    const typed = typedAmount(amount, decimals);
    if (typed === undefined) return 'Not yet known';
    total += typed;
  }
  return formatFigure(String(total), decimals);
}

const filled = (line: LineText) => [line.description.trim(), line.account, line.taxCode, line.amount.trim(), line.tax].some(Boolean);

export const started = (text: BillText) => [text.supplier.trim(), text.number.trim(), text.date].some(Boolean) || text.lines.some(filled);

const listed = (words: readonly string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

export function stillNeeded(text: BillText, choices: Choices, decimals: number): string[] {
  const needed = [!text.supplier.trim() && 'the supplier', !text.date && 'the bill date'].filter((word) => word !== false);
  const lines = text.lines.filter(filled);
  if (!lines.length) return [...needed, 'a line with an account and an amount'];
  for (const [index, line] of text.lines.entries()) {
    if (!filled(line)) continue;
    const missing = [
      !choices.accounts.some(({ code }) => code === line.account) && 'an account',
      choices.registered && !choices.taxCodes.some(({ code }) => code === line.taxCode) && 'a GST code',
      !typedAmount(line.amount, decimals) && 'an amount',
    ].filter((word) => word !== false);
    if (missing.length) needed.push(`${listed(missing)} on line ${index + 1}`);
  }
  return needed;
}

export function billFields(text: BillText, decimals: number, registered: boolean): BillDraftFields | string {
  if (!started(text)) return 'Write something from the bill first.';
  if (text.date && text.dueDate && text.dueDate < text.date) return 'The due date is before the bill date.';
  const lines: BillDraftLine[] = [];
  for (const [index, line] of text.lines.entries()) {
    if (!filled(line)) continue;
    const amount = line.amount.trim() ? typedAmount(line.amount, decimals) : null;
    if (amount === undefined || (amount !== null && (amount >= mostMinor || amount <= -mostMinor)))
      return `Line ${index + 1}: the amount cannot be read. Write a number with no more decimals than the currency has, or leave it empty.`;
    lines.push({
      description: line.description.trim() || null,
      account: line.account || null,
      amount: amount === null ? null : String(amount),
      taxCode: registered ? line.taxCode || null : null,
      ...(registered && line.taxReason && { taxReason: line.taxReason }),
      tax: registered ? line.tax : null,
    });
  }
  return {
    supplier: text.supplier.trim() || null,
    number: text.number.trim() || null,
    date: text.date || null,
    dueDate: text.dueDate || null,
    currency: text.currency,
    reference: text.reference.trim() || null,
    note: text.note.trim() || null,
    lines,
  };
}
