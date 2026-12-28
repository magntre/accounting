import { headings, type FileRow } from '../bank/file-columns.ts';
import { largestFile } from '../books/books-api.ts';
import type { CompareEntryColumns } from './compare-api.ts';

export const largestEntries = 8 * largestFile;

export type EntryDraft = {
  readonly skip: number;
  readonly date: string;
  readonly format: CompareEntryColumns['date']['format'];
  readonly account: string;
  readonly sides: boolean;
  readonly amount: string;
  readonly debit: string;
  readonly credit: string;
  readonly description: string;
  readonly reference: string;
  readonly totalColumn: string;
  readonly totalText: string;
};

export function entryDraft(rows: readonly FileRow[], row: FileRow, held: CompareEntryColumns | undefined): EntryDraft {
  const names = headings(row);
  const pick = (given: string | undefined, ...guesses: RegExp[]) =>
    given && names.includes(given) ? given : (guesses.map((guess) => names.find((name) => guess.test(name))).find(Boolean) ?? '');
  const date = pick(held?.date.column, /^date$/i, /date/i);
  const amount = pick(held?.amount, /^amount$/i, /amount/i);
  const debit = pick(held?.debit, /^debit/i, /debit/i);
  const credit = pick(held?.credit, /^credit/i, /credit/i);
  const dated = row.cells.indexOf(date);
  const first = dated < 0 ? '' : (rows.find(({ skip, cells }) => skip > row.skip && cells[dated]?.trim())?.cells[dated]!.trim() ?? '');
  return {
    skip: row.skip,
    date,
    format: held?.date.format ?? (/^\d{4}-/.test(first) ? 'YYYY-MM-DD' : 'DD/MM/YYYY'),
    account: pick(held?.account, /^(account )?code$/i, /code/i, /account/i),
    sides: !(held?.amount && names.includes(held.amount)) && (Boolean(debit && credit) || !amount),
    amount,
    debit,
    credit,
    description: pick(held?.description?.[0], /description/i, /detail|narration|memo/i),
    reference: pick(held?.reference, /^reference$/i, /reference|^ref|number/i),
    totalColumn: pick(held?.total?.column),
    totalText: held?.total?.text ?? '',
  };
}

export const stillToChoose = (draft: EntryDraft) =>
  [
    ['Date column', draft.date],
    ['Account code column of the entries', draft.account],
    ...(draft.sides
      ? [
          ['Debit column of the entries', draft.debit],
          ['Credit column of the entries', draft.credit],
        ]
      : [['Amount column of the entries', draft.amount]]),
  ].flatMap(([label, chosen]) => (chosen ? [] : [label]));

export const entriesReady = (draft: EntryDraft) => !stillToChoose(draft).length;

const written = { 'DD/MM/YYYY': /^\d{1,2}\/\d{1,2}\/\d{4}$/, 'YYYY-MM-DD': /^\d{4}-\d{2}-\d{2}$/ };

export function entriesFit(rows: readonly FileRow[], draft: EntryDraft): boolean {
  const names = rows.find(({ skip }) => skip === draft.skip)?.cells ?? [];
  const first = rows.find(({ skip, cells }) => skip > draft.skip && cells.some((cell) => cell.trim()));
  const cell = (name: string) => first?.cells[names.indexOf(name)]?.trim() ?? '';
  const date = cell(draft.date);
  const amounts = draft.sides ? [draft.debit, draft.credit] : [draft.amount];
  return (
    entriesReady(draft) &&
    Boolean(!draft.totalText || draft.totalColumn) &&
    (written[draft.format].test(date) || /^\d{1,2} [A-Za-z]{3,9} \d{4}$/.test(date)) &&
    Boolean(cell(draft.account)) &&
    amounts.some((name) => /\d/.test(cell(name)))
  );
}

export const readAs = (draft: EntryDraft) =>
  [`${draft.date} (${draft.format === 'YYYY-MM-DD' ? 'year' : 'day'} first)`, draft.account, draft.sides ? `${draft.debit} and ${draft.credit}` : draft.amount, draft.description, draft.reference].filter(Boolean).join(', ');

export function entryColumns(draft: EntryDraft): CompareEntryColumns {
  return {
    ...(draft.skip && { skip: draft.skip }),
    account: draft.account,
    ...(draft.sides ? { debit: draft.debit, credit: draft.credit } : { amount: draft.amount }),
    date: { column: draft.date, format: draft.format },
    ...(draft.description && { description: [draft.description] }),
    ...(draft.reference && { reference: draft.reference }),
    ...(draft.totalColumn && draft.totalText.trim() && { total: { column: draft.totalColumn, text: draft.totalText.trim() } }),
  };
}
