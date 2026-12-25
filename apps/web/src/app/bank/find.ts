import { formatFigure } from '../../../../../libs/web/src/format.ts';
import type { CodingChoices } from './coding-api.ts';
import type { Entered } from './parts-draft.ts';

export type Option = { readonly label: string; readonly words: string; readonly code?: string; readonly pays: NonNullable<Entered['pays']> };

type Document = CodingChoices['documents'][number];

export const named = (document: Document) => `${document.kind === 'bill' ? 'Bill' : 'Invoice'} ${document.number} ${document.party}`;

function inText(text: string, number: string): boolean {
  const escaped = number.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  return number !== '' && new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'iu').test(text);
}

export function fitting(documents: readonly Document[], line: { readonly amount: bigint; readonly text: string }): Document[] {
  const size = line.amount < 0n ? -line.amount : line.amount;
  return documents.filter((each) => BigInt(each.outstanding.amount) === size || inText(line.text, each.number));
}

export function options(choices: CodingChoices, fits: readonly Document[], decimals: number): Option[] {
  const documents = [...fits, ...choices.documents.filter((each) => !fits.includes(each))];
  return [
    ...documents.map((each) => ({
      label: `${named(each)}, ${formatFigure(each.outstanding.amount, decimals)} open`,
      words: named(each),
      pays: { document: each.id },
    })),
    ...choices.accounts.map((each) => ({ label: `${each.code} ${each.name}`, words: `${each.code} ${each.name}`, code: each.code, pays: { account: each.code } })),
  ];
}

export function found(all: readonly Option[], typed: string): Option | undefined {
  const text = typed.trim().toLowerCase();
  if (text === '') return undefined;
  const exact = all.find((each) => each.label.toLowerCase() === text) ?? all.find((each) => each.code?.toLowerCase() === text);
  if (exact) return exact;
  const words = text.split(/\s+/);
  const holding = all.filter((each) => words.every((word) => each.words.toLowerCase().includes(word)));
  return holding.length === 1 ? holding[0] : undefined;
}
