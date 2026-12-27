import { nilCodes } from '../tax/nz-boxes.ts';
import type { BillDraftFields } from '../../../../../libs/api/src/routes.ts';
import { formatFigure } from '../../../../../libs/web/src/format.ts';
import { typedAmount } from '../bank/parts-draft.ts';
import { emptyLine, linesFrom, type Choices, type LineText } from './repeat-draft.ts';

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

export function billFields(text: BillText, choices: Choices, decimals: number): BillDraftFields | string {
  const supplier = text.supplier.trim();
  const number = text.number.trim();
  if (!supplier) return 'Say who the supplier is.';
  if (!number) return 'Write the number on the bill.';
  if (!text.date) return 'Say the date of the bill.';
  if (text.dueDate && text.dueDate < text.date) return 'The due date is before the bill date.';
  const lines = linesFrom(text.lines, choices, decimals);
  if (typeof lines === 'string') return lines;
  return { supplier, number, date: text.date, dueDate: text.dueDate || null, currency: text.currency, reference: text.reference.trim() || null, note: text.note.trim() || null, lines };
}
