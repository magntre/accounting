import { headings, type FileRow } from '../bank/file-columns.ts';
import type { CompareEntryColumns } from './compare-api.ts';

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

export const entriesReady = (draft: EntryDraft) => Boolean(draft.date && draft.account && (draft.sides ? draft.debit && draft.credit : draft.amount));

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
