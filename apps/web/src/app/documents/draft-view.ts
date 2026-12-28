import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { codeLabels } from '../tax/nz-boxes.ts';
import type { BillDraft, BillDraftListed } from './drafts-api.ts';
import type { Books } from './documents-view.ts';

export type DraftBooks = Books & { readonly decimals: number };

export const twoDecimals = ['NZD', 'EUR', 'USD'];

export const decimalsFor = (currency: string, books: Pick<DraftBooks, 'currency' | 'decimals'>): number | null => (currency === books.currency ? books.decimals : twoDecimals.includes(currency) ? 2 : null);

export function figures(draft: Pick<BillDraft, 'currency' | 'lines'>, books: DraftBooks) {
  const currency = draft.currency ?? books.currency;
  const home = currency === books.currency;
  const decimals = decimalsFor(currency, books);
  const figure = (minor: string) => (decimals === null ? 'Unreadable' : home ? formatFigure(minor, decimals) : `${formatFigure(minor, decimals)} ${currency}`);
  const amounts = draft.lines.flatMap(({ amount }) => (amount === null ? [] : [BigInt(amount)]));
  const total = amounts.length ? figure(String(amounts.reduce((sum, amount) => sum + amount))) : 'Not given';
  const partial = amounts.length > 0 && amounts.length < draft.lines.length;
  return { currency, home, figure, total, partial };
}

export const mayApprove = (permissions: readonly string[] | undefined) => permissions?.includes('purchases.drafts.approve') ?? false;
export const mayDiscard = (permissions: readonly string[] | undefined) => permissions?.includes('purchases.drafts.write') ?? false;

export const mayApproveInvoices = (permissions: readonly string[] | undefined) => permissions?.includes('sales.drafts.approve') ?? false;
export const mayDraftInvoices = (permissions: readonly string[] | undefined) => permissions?.includes('sales.drafts.write') ?? false;

const dayIn = (books: Books) => (date: string | null) => (date === null ? 'Not given' : formatDay(date, Number(books.today.slice(0, 4))));

export function draftRow(draft: BillDraftListed, books: DraftBooks, unnamed = 'No supplier yet') {
  const day = dayIn(books)(draft.date);
  const number = draft.number ?? 'No number';
  return {
    id: draft.id,
    name: draft.supplier ?? unnamed,
    number,
    day,
    under: `${number}, ${draft.date === null ? 'no date' : `dated ${day}`}`,
    total: figures(draft, books).total,
    file: draft.file,
  };
}

export function draftView(draft: BillDraft, names: ReadonlyMap<string, string>, books: DraftBooks) {
  const { currency, home, figure, total, partial } = figures(draft, books);
  const day = dayIn(books);
  return {
    title: ['Draft bill', draft.number, draft.supplier].filter(Boolean).join(' '),
    dated: day(draft.date),
    total,
    totalName: `${partial ? 'Total so far' : 'Total'}${home || total === 'Not given' ? ` ${currency}` : ''}`,
    lines: draft.lines.map((line) => {
      const account = line.account === null ? 'No account' : [line.account, names.get(line.account)].filter(Boolean).join(' ');
      const code = line.taxCode === null ? '' : (codeLabels[line.taxCode] ?? line.taxCode);
      const tax = line.tax === null ? '' : `tax ${figure(line.tax)}`;
      return {
        what: line.description ?? (line.account === null ? 'No description' : (names.get(line.account) ?? 'No description')),
        under: [account, code, tax].filter(Boolean).join(', '),
        amount: line.amount === null ? 'No amount' : figure(line.amount),
      };
    }),
    about: [
      ['Supplier', draft.supplier ?? 'Not given'],
      ['Bill number', draft.number ?? 'Not given'],
      ['Bill date', day(draft.date)],
      ['Due', draft.dueDate === null ? 'No due date' : day(draft.dueDate)],
      ['Reference', draft.reference],
      ['Note', draft.note],
    ].flatMap(([label, value]) => (value ? [{ label: label!, value }] : [])),
  };
}

export type Became = 'approved' | 'discarded' | null;

export function goneDraft(became: Became) {
  if (became === 'approved') return { title: 'Bill approved', said: 'This draft was approved.', approved: true };
  if (became === 'discarded') return { title: 'Draft discarded', said: 'There is no draft here any more: it was discarded.', approved: false };
  return { title: 'Draft bill', said: 'This is no longer a draft: it was approved or discarded.', approved: false };
}
