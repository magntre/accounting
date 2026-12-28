import { formatFigure } from '../../../../../libs/web/src/format.ts';
import type { CodingChoices } from './coding-api.ts';
import { foreignDecimals, type Entered } from './parts-draft.ts';

export type Option = { readonly label: string; readonly words: string; readonly code?: string; readonly pays: NonNullable<Entered['pays']> };

type Document = CodingChoices['documents'][number];

export const named = (document: Document) => `${document.kind === 'bill' ? 'Bill' : 'Invoice'} ${document.number} ${document.party}`;

const refunds = (kind: Document['kind'], line: bigint) => (kind === 'invoice') === line < 0n;

export const openWords = (kind: Document['kind'], line: bigint) => (!refunds(kind, line) ? 'open' : kind === 'invoice' ? 'to refund' : 'due back to you');

export const payWords = (kind: Document['kind']) => (kind === 'bill' ? 'Match this bill' : 'Match this invoice');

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

const accountOption = ({ code, name }: CodingChoices['accounts'][number]): Option => ({ label: `${code} ${name}`, words: `${code} ${name}`, code, pays: { account: code } });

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
    ...choices.accounts.map(accountOption),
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

export function billedNote(
  choices: CodingChoices,
  line: { readonly amount: bigint; readonly currency: string; readonly text: string },
  parts: readonly Pick<Entered, 'find' | 'pays'>[],
): { readonly words: string; readonly account?: Option } | undefined {
  const { billed = [] } = choices;
  const typed = parts.filter(({ pays }) => !pays).map(({ find }) => find);
  const numbered = billed.filter(({ number }) => [line.text, ...typed].some((text) => inText(text, number)));
  const sized = fitting(choices, line).length ? [] : billed.filter(({ total }) => total.currency === line.currency && BigInt(total.amount) === line.amount);
  const [first, ...rest] = numbered.length ? numbered : sized;
  if (!first) return undefined;
  const clearing = choices.accounts.find(({ code }) => code === first.account);
  if (clearing && parts.some(({ pays }) => pays && 'account' in pays && pays.account === clearing.code)) return undefined;
  const account = clearing && accountOption(clearing);
  const invoice = `Invoice ${first.number} ${first.party}${rest.length ? ` (and ${rest.length} more)` : ''}`;
  const who = numbered.length ? `${invoice} was sent by your billing system.` : `This line is the amount of ${invoice}, which your billing system sent.`;
  const where = account ? `the clearing account ${account.label}` : "your billing system's clearing account";
  const advice = numbered.length ? 'code this money there, not as a sale' : 'if this money is for it, code it there, not as a sale';
  const offered = parts.some(({ pays }) => pays && 'document' in pays) ? undefined : account;
  return { words: `${who} It is paid through ${where}: ${advice}.`, ...(offered && { account: offered }) };
}
