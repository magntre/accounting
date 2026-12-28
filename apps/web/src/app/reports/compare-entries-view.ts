import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import type { CompareEntries, CompareEntryItem } from '../../../../../libs/api/src/routes.ts';
import type { ApiError } from '../api.ts';
import { describe, type Words } from '../books/file-texts.ts';
import { reportProblem } from './report-texts.ts';

export const mostShown = 50;

type Kind = CompareEntryItem['kind'];
type Ours = NonNullable<CompareEntryItem['ours']>;

const kinds: Record<Kind, { readonly heading: string; readonly advice: string }> = {
  not_there: { heading: 'Here, not in the old system', advice: 'Enter it in the old system, or undo it here if it was entered twice or by mistake.' },
  not_here: { heading: 'In the old system, not here', advice: 'Enter it here, or correct the old system if it is wrong there.' },
  other_account: { heading: 'On another account', advice: 'Decide which account is right, and correct the side that has it wrong.' },
  other_amount: { heading: 'With another amount', advice: 'Check the document or the bank line: one of the two amounts is wrong.' },
  other_day: { heading: 'On another day', advice: 'The same amount on both sides. Check which day is right: it matters when one is in another month.' },
};

const words: Words = {
  bad_amount: 'This is not an amount in the currency of your books.',
  both_sides: 'Debit and credit are both filled in.',
  no_account: 'The row has an amount and no account code. Every entry needs one, and only one total row can be named.',
  bad_date: 'This is not a date as chosen.',
  long_text: 'The description or reference of the row is too long.',
  no_rows: 'The file has no row with an amount.',
  total_row: 'The file must have exactly one row with that total text.',
  total_differs: 'The total row does not agree with the rows.',
  too_large_total: 'The amounts add up to more than can be stored.',
  bad_header: 'A column chosen is not in this row of headings.',
  bad_mapping: 'The columns chosen cannot be used.',
  too_large: 'There are too many entries on these accounts to pair at once.',
  no_matching: 'Compare the trial balance first.',
};

export function entriesProblem(error: ApiError): { readonly text: string; readonly details: readonly string[] } {
  const details = error.details.slice(0, 20).map((detail) => describe(detail, words));
  if (details.length) return { text: 'Nothing was compared.', details };
  if (error.status === 413) return { text: 'That file is too large. Save only the month.', details };
  if (error.status === 429) return { text: 'Others are comparing just now. Try again in a minute.', details };
  return { text: reportProblem(error), details };
}

const counted = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function opened(ours: Ours, month: { from: string; to: string }) {
  const documents = ours.documents.map(({ id, kind, number }) => ({
    label: [kind === 'bill' ? 'Bill' : 'Invoice', number].filter(Boolean).join(' '),
    path: kind === 'bill' ? `/purchases/bills/${id}` : `/sales/invoices/${id}`,
    query: {},
  }));
  if (documents.length) return documents;
  const day = ours.day > month.to ? { from: ours.day, to: ours.day } : { from: month.from, to: ours.day };
  const together = ours.code.split(' + ');
  return together.map((account) => ({
    label: together.length > 1 ? `Open the lines of ${account}` : 'Open the account’s lines',
    path: '/reports/account-lines',
    query: { account, ...day, back: 'compare' },
  }));
}

export function entriesView(answer: CompareEntries, differences: ReadonlyMap<string, bigint>, names: ReadonlyMap<string, string>) {
  const { decimals } = answer;
  const figure = (minor: bigint | string) => formatFigure(String(minor), decimals);
  const named = (code: string) => names.get(code) ?? code;
  const order = Object.keys(kinds) as Kind[];
  const side = (entry: { code: string; day: string; amount: string; description: string }, other?: string) =>
    [formatDay(entry.day, 0), figure(entry.amount), other !== undefined && other !== entry.code ? `on ${named(entry.code)}` : '', entry.description].filter(Boolean).join(', ');
  const item = ({ theirs, ours }: CompareEntryItem) => ({
    ours: ours && side(ours, theirs?.code),
    theirs: theirs && [side(theirs, ours?.code), theirs.reference, `row ${theirs.row}`].filter(Boolean).join(', '),
    links: ours ? opened(ours, answer) : [],
  });
  const accounts = answer.accounts.map(({ code, explained, items }) => {
    const difference = differences.get(code) ?? 0n;
    const left = difference - BigInt(explained);
    const share = BigInt(explained) * (difference < 0n ? -1n : 1n);
    const beyond = items.length > 0 && left !== 0n && (share < 0n || share > (difference < 0n ? -difference : difference));
    const sorted = [...items].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
    const shown = sorted.slice(0, mostShown);
    return {
      account: named(code),
      sum: answer.foreign.includes(code)
        ? 'This account has lines in another currency, which are not paired: some entries below may have their partner among them, and the rate can be part of the difference.'
        : beyond
        ? `These come to ${figure(explained)}, where the difference is ${figure(difference)}. A difference from before this month can be the reason (compare the month before).`
        : [
          !items.length ? 'Every entry of the month has a partner.' : left ? `These explain ${figure(explained)} of ${figure(difference)}.` : `These explain all of ${figure(difference)}.`,
          left ? `${figure(left)} is left without an entry: a difference from before this month can be the reason (compare the month before).` : '',
        ]
          .filter(Boolean)
          .join(' '),
      groups: order.flatMap((kind) => {
        const of = shown.filter((one) => one.kind === kind);
        return of.length ? [{ ...kinds[kind], items: of.map(item) }] : [];
      }),
      more: sorted.length > shown.length ? `${counted(sorted.length - shown.length, 'more is', 'more are')} not shown: put these right and compare again.` : '',
    };
  });
  const rows = answer.unmatched.map(({ code, rows }) => `${code} (${counted(rows, 'row', 'rows')})`).join(', ');
  return {
    notes: [
      answer.daysSummed ? `${counted(answer.daysSummed, 'day', 'days')} where one line on one side equals several on the other ${answer.daysSummed === 1 ? 'was' : 'were'} counted as the same.` : '',
      answer.outside ? `Left out as dated outside ${formatDay(answer.from, 0)} to ${formatDay(answer.to, 0)}: ${counted(answer.outside, 'row', 'rows')}.` : '',
      rows ? `No account here for: ${rows}.` : '',
      answer.foreign.length ? `Lines in another currency are not paired: ${answer.foreign.map(named).join(', ')}.` : '',
    ].filter(Boolean),
    accounts,
  };
}
