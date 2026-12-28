import { formatFigure } from '../../../../../libs/web/src/format.ts';
import type { CodingChoices } from './coding-api.ts';
import { foreignDecimals, type Entered } from './parts-draft.ts';

export type Option = { readonly label: string; readonly words: string; readonly code?: string; readonly pays: NonNullable<Entered['pays']> };

type Document = CodingChoices['documents'][number];

export const named = (document: Document) => `${document.kind === 'bill' ? 'Bill' : 'Invoice'} ${document.number} ${document.party}`;

const refunds = (kind: Document['kind'], line: bigint) => (kind === 'invoice') === line < 0n;

export const openWords = (kind: Document['kind'], line: bigint) => (!refunds(kind, line) ? 'open' : kind === 'invoice' ? 'to refund' : 'due back to you');

export const payWords = (kind: Document['kind'], line: bigint) =>
  !refunds(kind, line) ? (kind === 'bill' ? 'Pay this bill' : 'Match this invoice') : kind === 'invoice' ? 'Refund this invoice' : 'Match this bill';

function inText(text: string, number: string): boolean {
  const escaped = number.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  return number !== '' && new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'iu').test(text);
}

export const documentsOf = ({ documents, foreignDocuments = [] }: CodingChoices): readonly Document[] => [...documents, ...foreignDocuments];

export function fitting({ documents, foreignDocuments = [] }: CodingChoices, line: { readonly amount: bigint; readonly text: string }): Document[] {
  const size = line.amount < 0n ? -line.amount : line.amount;
  return [
    ...documents.filter((each) => BigInt(each.outstanding.amount) === size || inText(line.text, each.number)),
    ...foreignDocuments.filter((each) => inText(line.text, each.number)),
  ];
}

export function options(choices: CodingChoices, fits: readonly Document[], { amount: line, decimals }: { readonly amount: bigint; readonly decimals: number }): Option[] {
  const foreign = new Set(choices.foreignDocuments);
  const documents = [...fits, ...documentsOf(choices).filter((each) => !fits.includes(each))];
  return [
    ...documents.map((each) => {
      const { amount, currency } = each.outstanding;
      const abroad = foreign.has(each);
      return {
        label: `${named(each)}, ${formatFigure(amount, abroad ? foreignDecimals : decimals)}${abroad ? ` ${currency}` : ''} ${openWords(each.kind, line)}`,
        words: named(each),
        pays: abroad ? { document: each.id, currency } : { document: each.id },
      };
    }),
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
