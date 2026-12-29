import { largestAmount, type ErrorDetail } from '../../../../../libs/api/src/errors.ts';
import { formatFigure } from '../../../../../libs/web/src/format.ts';
import type { ApiError } from '../api.ts';
import { shownNote } from '../list-page.ts';
import { booksNeedSentence } from '../missing-role-texts.ts';
import { codeLabels } from '../tax/nz-boxes.ts';
import type { OpeningItems } from './books-api.ts';
import { describe, fileProblem, type Words } from './file-texts.ts';

const words: Words = {
  no_opening: 'Enter the opening balances first. Unpaid invoices and bills come after them.',
  bad_header: 'The first row must be kind,number,party,date,account,code,gross,tax,supply_info, and may go on with due_date,currency,home_value.',
  field_count: 'This row does not have as many fields as the first row.',
  too_many_rows: 'The file has more than 1,000 rows. Split it.',
  too_large: 'The file is over 256 KiB. Split it.',
  nothing: 'The file has no rows.',
  no_item: 'It is removed already.',
  item_booked: 'It is an approved bill, so its booking stands.',
  item_exists: 'An invoice or bill with this number is saved already with other details.',
  kind: 'Write invoice or bill.',
  number: 'Enter a number of at most 50 characters.',
  party: 'Enter the customer or supplier, at most 200 characters.',
  account: 'Use the code of an account in your chart that is not a bank account. An account with a special use cannot be used, except the one for sales.',
  account_stopped: 'That account is not in use. Press Use again for it on Settings, Chart of accounts.',
  bad_amount: `Enter an amount such as 1234.50, at most ${largestAmount}, without commas. A foreign row also needs its value in your books' currency, with the same sign.`,
  currency: "Write USD or EUR, or leave it empty for your books' currency.",
  total: 'An invoice or bill comes to more than zero.',
  tax_code: 'This is not a tax code for this kind of document on that day.',
  'unknown-tax-code': 'This is not a tax code for this kind of document on that day.',
  'not-registered': 'You were not registered for GST on this date, so leave code and tax empty.',
  tax_amount: "The tax does not fit the code. Write the document's own tax, or none for a code without tax.",
  tax_above: 'The GST is more than this amount can hold. Give the GST inside what is still unpaid, not the GST on the whole invoice or bill. If it is partly paid, change the GST in the file to that part, or type this one by hand.',
  supply_info: 'For a bill line with tax write held or not_held: do you hold its tax invoice? Leave it empty on other rows.',
  two_dates: 'The rows of one document have the same date and due date.',
  two_currencies: 'The rows of one document have the same currency.',
  'not-built': 'This tax cannot be worked out here yet, such as GST on a sale over $225,000 or in another currency.',
  'tax-reason': 'This tax code needs a reason, which a file cannot give.',
};

const dates: Words = {
  date: 'Write the date as YYYY-MM-DD, not after the opening date.',
  due_date: 'Write the due date as YYYY-MM-DD, not before the date, or leave it empty.',
};

const codesToWrite = (codes: string) => `Write one of these: ${codes.split(' ').map((code) => `${code} (${codeLabels[code] ?? code})`).join(', ')}.`;

export function creditWords(row: number | undefined, kind: string, amount: string, party: string): string {
  const bill = kind === 'bill';
  const why = bill ? `you paid ${party} too much, or were credited` : `${party} paid too much or was credited`;
  const next = row === undefined ? 'Do not enter it' : 'Take it out of the file';
  return `${row === undefined ? 'This' : `Row ${row}`} is a credit of ${amount}: ${why}. It cannot be brought in here yet. ${next}, and keep a note of it: the opening balance for what ${bill ? 'you owe' : 'you are owed'} already counts it if it came from your old system’s trial balance.`;
}

export function rowProblem(detail: ErrorDetail): string {
  const { code, column, value } = detail;
  if (code === 'credit' && value) {
    const [kind, amount, ...party] = value.split('\t');
    return creditWords(detail.row, kind!, amount!, party.join('\t'));
  }
  if (code === 'no_role') return booksNeedSentence(value);
  if (code === 'bad_date') return describe(detail, { ...words, bad_date: dates[column ?? 'date'] ?? dates['date']! });
  const said = describe(detail, words);
  return code === 'tax_code' && value ? `${said} ${codesToWrite(value)}` : said;
}

export const problem = (step: 'check' | 'save', error: ApiError) =>
  fileProblem(error, step === 'save', { done: 'saved', unsure: 'We could not tell whether they were saved. Check the file again: what is saved shows as saved already.' });

export const documents = (count: number) => (count === 1 ? '1 invoice or bill' : `${count} invoices and bills`);

export function found({ added, known, contacts }: OpeningItems): string {
  const stored = known ? `, ${documents(known)} saved already` : '';
  const made = contacts ? ` ${contacts} new ${contacts === 1 ? 'contact' : 'contacts'}.` : '';
  return `${added ? documents(added) : 'Nothing'} new${stored}.${made}`;
}

export function sideRows({ sides }: Pick<OpeningItems, 'sides'>, decimals: number) {
  return sides.map(({ side, file, opening, difference, atHome }) => {
    const owed = side === 'receivable' ? 'Owed to you' : 'You owe';
    const figure = (money: { amount: string }, home?: { amount: string }) =>
      atHome ? `${formatFigure(money.amount, 2)} (${formatFigure(home!.amount, decimals)})` : formatFigure(money.amount, decimals);
    return {
      name: atHome ? `${owed}, ${file.currency}` : owed,
      file: figure(file, atHome?.file),
      opening: figure(opening, atHome?.opening),
      difference: figure(difference, atHome?.difference),
    };
  });
}

export const itemName = ({ kind, number, party }: { kind: 'invoice' | 'bill'; number: string; party: string }) =>
  kind === 'invoice' ? `Invoice ${number} to ${party}` : `Bill ${number} from ${party}`;

export const keptWords = {
  paid: 'A payment is recorded on it. Undo that to remove it.',
  credited: 'A credit note is on it, so it stays.',
  sent: 'Your billing system sent it, so it stays.',
};

const whyKept: Words = {
  item_sent: keptWords.sent,
  item_paid: 'A payment is recorded on it, so it stays. Undo that first.',
  item_credited: keptWords.credited,
};

export const removalProblem = (error: ApiError) =>
  error.details.length
    ? error.details.map((detail) => whyKept[detail.code] ?? rowProblem(detail)).join(' ')
    : fileProblem(error, true, { done: 'removed', unsure: 'We could not tell whether it was removed. Look at the list again.' });

export function savedVisible<Item>(items: readonly Item[], totalled: boolean, shown: number, printing: boolean) {
  const note = totalled ? shownNote(shown, items.length, 'The figures above count them all.') : `${shown} of ${items.length} shown.`;
  return { items: printing ? items : items.slice(0, shown), more: items.length > shown ? note : '' };
}

type Side = OpeningItems['sides'][number];

function inOneTotal(sides: readonly Side[], side: Side['side']) {
  const home = sides.find((each) => each.side === side && !each.atHome);
  const others = sides.filter((each) => each.side === side && each.atHome && !BigInt(each.atHome.opening.amount) && !BigInt(each.opening.amount));
  const worth = others.reduce((sum, each) => sum + BigInt(each.atHome!.file.amount), 0n);
  return home && others.length && worth > 0n && BigInt(home.difference.amount) === -worth ? { others, worth } : undefined;
}

export function oneTotalWords({ sides }: Pick<OpeningItems, 'sides'>, decimals: number): readonly string[] {
  return (['receivable', 'payable'] as const).flatMap((side) => {
    const found = inOneTotal(sides, side);
    if (!found) return [];
    const home = found.others[0]!.atHome!.file.currency;
    const lines = found.others.map(({ file, atHome }) => `a line of ${formatFigure(file.amount, 2)} ${file.currency} worth ${formatFigure(atHome!.file.amount, decimals)} ${home}`);
    const owed = side === 'receivable' ? 'what you are owed' : 'what you owe';
    return [`These look like the same money seen twice: the ${home} opening balance for ${owed} seems to include what is in ${found.others.map(({ file }) => file.currency).join(' and ')}. Correct the opening balances: lower the ${home} amount by ${formatFigure(String(found.worth), decimals)} and add ${lines.join(', and ')}.`];
  });
}

export function sideWords({ sides, savable }: Pick<OpeningItems, 'sides'> & { savable: boolean }, decimals: number): readonly string[] {
  return sides.map(({ side, file, opening, difference, atHome }) => {
    const owed = side === 'receivable' ? 'what you are owed' : 'what you owe';
    const inCurrency = BigInt(difference.amount);
    const valueOnly = atHome && !inCurrency ? atHome : undefined;
    const gap = valueOnly ? BigInt(valueOnly.difference.amount) : inCurrency;
    const about = `For ${owed}${atHome ? ` in ${file.currency}` : ''}`;
    if (!gap) return `${about}, this agrees with the opening balances.`;
    const size = formatFigure(String(gap < 0n ? -gap : gap), inCurrency && atHome ? 2 : decimals);
    const figure = valueOnly ? `${size} ${valueOnly.difference.currency}` : size;
    const said = valueOnly ? 'the amounts agree, but their value is' : 'this is';
    const credit = gap > 0n && BigInt(opening.amount) && !valueOnly ? ' A credit you left out of the file may explain it: the opening balance already counts it.' : '';
    return `${about}, ${said} ${figure} ${gap > 0n ? 'more' : 'less'} than the opening balances have.${credit}${savable ? ' You can still save.' : ''}`;
  });
}
