import { splitCsv } from '../../../../../libs/api/src/csv.ts';
import { headings, type FileRow } from '../bank/file-columns.ts';
import type { CompareMatching } from './compare-api.ts';

export type Draft = {
  readonly skip: number;
  readonly code: string;
  readonly name: string;
  readonly sides: boolean;
  readonly amount: string;
  readonly debit: string;
  readonly credit: string;
  readonly totalColumn: string;
  readonly totalText: string;
  readonly ignore: NonNullable<CompareMatching['ignore']>;
  readonly accounts: Readonly<Record<string, string>>;
  readonly retained: string;
  readonly unrealised: string;
  readonly together: readonly (readonly string[])[];
  readonly left: readonly string[];
};

export type Theirs = { readonly code: string; readonly name: string };

const mostRows = 10_000;
const mostAccounts = 500;

export function draftFor(row: FileRow, held: CompareMatching | null): Draft {
  const names = headings(row);
  const pick = (given: string | undefined, ...guesses: RegExp[]) =>
    given && names.includes(given) ? given : (guesses.map((guess) => names.find((name) => guess.test(name))).find(Boolean) ?? '');
  const amount = pick(held?.amount, /^(amount|balance)$/i, /amount|balance/i);
  const debit = pick(held?.debit, /^debit/i, /debit/i);
  const credit = pick(held?.credit, /^credit/i, /credit/i);
  const code = pick(held?.code, /^(account )?code$/i, /code/i, /^account$/i);
  const named = pick(held?.name, /^(account )?name$/i, /name|description/i, /^account$/i);
  return {
    skip: row.skip,
    code,
    name: named === code ? '' : named,
    sides: held?.amount && names.includes(held.amount) ? false : Boolean(debit && credit) || !amount,
    amount,
    debit,
    credit,
    totalColumn: pick(held?.total?.column),
    totalText: held?.total?.text ?? '',
    ignore: held?.ignore?.filter(({ column }) => names.includes(column)) ?? [],
    accounts: held?.accounts ?? {},
    retained: held?.retained ?? '',
    unrealised: held?.unrealised ?? '',
    together: held?.together ?? [],
    left: held?.left ?? [],
  };
}

export function theirAccounts(text: string, draft: Draft): readonly Theirs[] {
  const [heading, ...rows] = splitCsv(text, draft.skip, mostRows).records.map(({ fields }) => fields);
  const at = (column: string) => (column ? (heading?.indexOf(column) ?? -1) : -1);
  const code = at(draft.code);
  if (code < 0) return [];
  const name = at(draft.name);
  const total = at(draft.totalColumn);
  const left = draft.ignore.map(({ column, text: start }) => ({ column: at(column), start }));
  const found = new Map<string, Theirs>();
  for (const fields of rows) {
    const given = fields[code]?.trim() ?? '';
    const isTotal = total >= 0 && fields[total]?.trim() === draft.totalText;
    if (!given || isTotal || left.some(({ column, start }) => fields[column]?.trim().startsWith(start))) continue;
    if (!found.has(given)) found.set(given, { code: given, name: fields[name]?.trim() ?? '' });
    if (found.size === mostAccounts) break;
  }
  return [...found.values()];
}

export function toMatch(theirs: readonly Theirs[], ours: ReadonlySet<string>, draft: Draft, every: boolean): readonly Theirs[] {
  return every ? theirs : theirs.filter(({ code }) => !ours.has(code) || draft.accounts[code]);
}

export function choices<Account extends { readonly code: string }>(accounts: readonly Account[], chosen: string, open: boolean): readonly Account[] {
  return open ? accounts : accounts.filter(({ code }) => code === chosen);
}

export function unmatched(theirs: readonly Theirs[], ours: ReadonlySet<string>, draft: Draft): readonly Theirs[] {
  return theirs.filter(({ code }) => !ours.has(code) && !draft.accounts[code]);
}

export function changedSince(held: CompareMatching, row: FileRow, theirs: readonly Theirs[], ours: ReadonlySet<string>): readonly string[] {
  const names = headings(row);
  const missing = [held.code, held.name, held.amount, held.debit, held.credit, held.total?.column, ...(held.ignore ?? []).map(({ column }) => column)]
    .filter((column) => column && !names.includes(column))
    .map((column) => `The file has no column “${column}”.`);
  const added = missing.length ? [] : unmatched(theirs, ours, draftFor(row, held)).filter(({ code }) => !held.left?.includes(code));
  const list = added.map(({ code, name }) => [code, name].filter(Boolean).join(' ')).join(', ');
  return added.length ? [`New in this file, with no account here: ${list}.`] : missing;
}

export function matchingOf(draft: Draft): CompareMatching {
  const accounts = Object.fromEntries(Object.entries(draft.accounts).filter(([, code]) => code));
  const together = draft.together.map((codes) => codes.filter(Boolean)).filter((codes) => codes.length);
  return {
    ...(draft.skip && { skip: draft.skip }),
    code: draft.code,
    ...(draft.name && { name: draft.name }),
    ...(draft.sides ? { debit: draft.debit, credit: draft.credit } : { amount: draft.amount }),
    ...(draft.totalColumn && draft.totalText.trim() && { total: { column: draft.totalColumn, text: draft.totalText.trim() } }),
    ...(draft.ignore.length && { ignore: draft.ignore }),
    ...(Object.keys(accounts).length && { accounts }),
    ...(together.length && { together: together as string[][] }),
    ...(draft.retained && { retained: draft.retained }),
    ...(draft.unrealised && { unrealised: draft.unrealised }),
    ...(draft.left.length && { left: [...draft.left] }),
  };
}

export const ready = (draft: Draft) => Boolean(draft.code && (draft.sides ? draft.debit && draft.credit : draft.amount));
