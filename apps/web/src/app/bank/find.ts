import { apart, calledBy, formatFigure } from '../../../../../libs/web/src/format.ts';
import type { CodingChoices } from './coding-api.ts';
import { foreignDecimals, type Entered } from './parts-draft.ts';

export type Option = { readonly label: string; readonly words: string; readonly code?: string; readonly pays: NonNullable<Entered['pays']> };

type Document = CodingChoices['documents'][number];

const called = ({ kind, number, party, date }: Document, thisYear: number) =>
  `${calledBy(kind === 'bill' ? 'Bill' : 'Invoice', number, date, thisYear)}${number ? '' : ','} ${party}`;

export function namesOf(choices: CodingChoices, thisYear = new Date().getFullYear()): ReadonlyMap<string, string> {
  const documents = [...documentsOf(choices)].sort((one, other) => one.id.localeCompare(other.id));
  const names = apart(documents.map((each) => called(each, thisYear)));
  return new Map(documents.map(({ id }, at) => [id, names[at]!]));
}

const refunds = (kind: Document['kind'], line: bigint) => (kind === 'invoice') === line < 0n;

export const openWords = (kind: Document['kind'], line: bigint) => (!refunds(kind, line) ? 'open' : kind === 'invoice' ? 'to refund' : 'due back to you');

export const payWords = (kind: Document['kind']) => (kind === 'bill' ? 'Match this bill' : 'Match this invoice');

function inText(text: string, number: string): boolean {
  const escaped = number.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  const [before, after] = /^\d+$/.test(number) ? ['|\\p{N}[-/.,]', '|[-/.,]\\p{N}'] : ['', ''];
  return number !== '' && new RegExp(`(?<![\\p{L}\\p{N}]${before})${escaped}(?![\\p{L}\\p{N}]${after})`, 'iu').test(text);
}

export const documentsOf = ({ documents, foreignDocuments = [] }: CodingChoices): readonly Document[] => [...documents, ...foreignDocuments];

export function fitting({ documents, foreignDocuments = [] }: CodingChoices, line: { readonly amount: bigint; readonly text: string }): Document[] {
  const size = line.amount < 0n ? -line.amount : line.amount;
  return [
    ...documents.filter((each) => BigInt(each.outstanding.amount) === size || inText(line.text, each.number)),
    ...foreignDocuments.filter((each) => inText(line.text, each.number)),
  ];
}

export function matching(choices: CodingChoices, line: { readonly amount: bigint; readonly text: string }): Document[] {
  const size = line.amount < 0n ? -line.amount : line.amount;
  const fits = fitting(choices, line);
  if (fits.length <= 1) return fits;
  if (fits.some((each) => choices.foreignDocuments?.includes(each))) return [];
  const sized = fits.filter((each) => BigInt(each.outstanding.amount) === size);
  const named = documentsOf(choices).filter(({ party }) => inText(line.text, party));
  const score = ({ number, party }: Document) => {
    const inLonger = named.some((other) => other.party.length > party.length && inText(other.party, party));
    return Number(inText(line.text, number)) + Number(inText(line.text, party) && !inLonger);
  };
  const best = Math.max(0, ...sized.map(score));
  const top = sized.filter((each) => score(each) === best);
  const numberedElsewhere = sized.length < fits.length && !top.some(({ number }) => inText(line.text, number));
  return numberedElsewhere || top.length > 2 ? [] : top;
}

export const matchWords = (name: string) => `Match ${name.charAt(0).toLowerCase()}${name.slice(1)}`;

const accountOption = ({ code, name }: CodingChoices['accounts'][number]): Option => ({ label: `${code} ${name}`, words: `${code} ${name}`, code, pays: { account: code } });

export function transferOptions({ transfers }: CodingChoices, line: bigint): Option[] {
  const way = line < 0n ? 'To' : 'From';
  return (transfers?.accounts ?? []).map(({ code, name }) => {
    const label = `${way} my other account: ${code} ${name}`;
    return { label, words: label, code, pays: { transfer: code } };
  });
}

export function options(choices: CodingChoices, fits: readonly Document[], { amount: line, decimals }: { readonly amount: bigint; readonly decimals: number }, thisYear?: number): Option[] {
  const foreign = new Set(choices.foreignDocuments);
  const documents = [...fits, ...documentsOf(choices).filter((each) => !fits.includes(each))];
  const names = namesOf(choices, thisYear);
  return [
    ...documents.map((each) => {
      const { amount, currency } = each.outstanding;
      const abroad = foreign.has(each);
      return {
        label: `${names.get(each.id)!}, ${formatFigure(amount, abroad ? foreignDecimals : decimals)}${abroad ? ` ${currency}` : ''} ${openWords(each.kind, line)}`,
        words: names.get(each.id)!,
        pays: abroad ? { document: each.id, currency } : { document: each.id },
      };
    }),
    ...transferOptions(choices, line),
    ...choices.accounts.filter(({ role }) => role !== 'money_held').map(accountOption),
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
): { readonly words: string; readonly account?: Option; readonly refunded?: { readonly id: string; readonly number: string } } | undefined {
  const { billed = [] } = choices;
  const typed = parts.filter(({ pays }) => !pays).map(({ find }) => find);
  const numbered = billed.filter(({ number }) => [line.text, ...typed].some((text) => inText(text, number)));
  const sized = fitting(choices, line).length ? [] : billed.filter(({ total }) => total.currency === line.currency && BigInt(total.amount) === line.amount);
  const out = line.amount < 0n;
  const billsNumbers = out ? new Set(fitting(choices, line).map(({ number }) => number)) : undefined;
  const [first, ...rest] = billsNumbers ? numbered.filter(({ number }) => !billsNumbers.has(number)) : numbered.length ? numbered : sized;
  if (!first) return undefined;
  const recorded = out ? first.refundedFrom : undefined;
  const clearing = choices.accounts.find(({ code }) => code === (recorded ?? first.account));
  const chosen = clearing && parts.some(({ pays }) => pays && 'account' in pays && pays.account === clearing.code);
  if (chosen && (!out || recorded)) return undefined;
  const account = clearing && accountOption(clearing);
  const invoice = `invoice ${first.number} for ${first.party}${rest.length ? ` (and ${rest.length} more)` : ''}`;
  const where = account ? `the clearing account ${account.label}` : "your billing system's clearing account";
  const way = !account ? 'It is paid through' : first.usedBefore ? 'Its payments go through' : 'Money for it usually goes through';
  const offered = chosen || parts.some(({ pays }) => pays && 'document' in pays) ? undefined : account;
  if (out) {
    const from = account ? `the clearing account ${account.label}` : 'a gateway clearing account';
    const to = account ? 'that account' : 'that same account';
    const words = recorded
      ? `A refund of this amount is recorded on ${invoice}. If this money is that refund, code it to ${from}, not to the invoice.`
      : `This looks like a refund of ${invoice}, which your billing system sent. Record the refund on the invoice, after its credit note, from ${from}. Then code this money to ${to}, not to the invoice.`;
    return { words, refunded: { id: first.id, number: first.number }, ...(offered && { account: offered }) };
  }
  const words = numbered.length
    ? `I${invoice.slice(1)} was sent by your billing system. ${way} ${where}: code this money there, not as a sale.`
    : `This line is the same amount as ${invoice}, which your billing system sent. If this money is for it, code it to ${where}, not as a sale.`;
  return { words, ...(offered && { account: offered }) };
}
