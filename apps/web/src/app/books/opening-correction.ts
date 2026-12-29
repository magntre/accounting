import type { ErrorDetail } from '../../../../../libs/api/src/errors.ts';
import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import type { ApiError } from '../api.ts';
import type { FileRow } from '../bank/file-columns.ts';
import { foreignDecimals, wireAmount } from '../bank/parts-draft.ts';
import { codeProblem } from '../settings/authenticator-texts.ts';
import type { OpeningCorrection, OpeningCorrectionPlan } from './opening-correction-api.ts';
import type { Balance } from './opening-file.ts';
import { openingCsv, plain, typedProblem, typedWords } from './opening-typed.ts';

export type Line = { readonly code: string; readonly currency: string; readonly debit: string; readonly credit: string; readonly home: string };

export function bookedLines({ rows }: OpeningCorrection, decimals: number): readonly Line[] {
  return rows.map(({ code, side, amount, home }) => {
    const written = wireAmount(BigInt(amount.amount), home ? foreignDecimals : decimals);
    return {
      code,
      currency: home ? amount.currency : '',
      debit: side === 'debit' ? written : '',
      credit: side === 'credit' ? written : '',
      home: home ? wireAmount(BigInt(home.amount), decimals) : '',
    };
  });
}

export const ourLines = (rows: readonly FileRow[]): readonly Line[] =>
  rows.slice(1).map(({ cells: [code = '', debit = '', credit = '', currency = '', home = ''] }) => ({ code, debit, credit, currency, home }));

export function balanceLines(balances: readonly Balance[], decimals: number): readonly Line[] {
  const written = (minor: bigint, places = decimals) => (minor === 0n ? '' : wireAmount(minor, places));
  return balances.map(({ code, debit, credit, abroad }) => {
    if (!abroad) return { code, currency: '', debit: written(debit), credit: written(credit), home: '' };
    const held = written(abroad.amount, foreignDecimals);
    return { code, currency: abroad.currency, debit: debit ? held : '', credit: credit ? held : '', home: written(debit || credit) };
  });
}

export function correctionFile(lines: readonly Line[]) {
  const sent = lines.filter(({ debit, credit, home }) => [debit, credit, home].some((value) => value.trim()));
  const rows = sent.map(({ code, debit, credit, currency, home }) => [code, plain(debit), plain(credit), currency, plain(home)]);
  return { codes: sent.map(({ code }) => code), csv: openingCsv(rows) };
}

type Figure = OpeningCorrectionPlan['changes'][number]['before'];

function sided({ amount }: Figure, places: number): string {
  if (amount === '0') return formatFigure(amount, places);
  return `${formatFigure(amount.replace('-', ''), places)} ${amount.startsWith('-') ? 'credit' : 'debit'}`;
}

const sideOf = ({ amount }: Figure) => (amount === '0' ? '' : amount.startsWith('-') ? ' credit' : ' debit');

function abroad(foreign: Figure & { currency: string }, home: Figure & { currency: string }, decimals: number): string {
  const figure = ({ amount }: Figure, places: number) => formatFigure(amount.replace('-', ''), places);
  const worthSide = sideOf(home) === sideOf(foreign) ? '' : sideOf(home);
  return `${figure(foreign, foreignDecimals)} ${foreign.currency}${sideOf(foreign)} (${figure(home, decimals)} ${home.currency}${worthSide})`;
}

const labelled = (code: string, names: ReadonlyMap<string, string>) => `${code} ${names.get(code) ?? ''}`.trim();

export function changeRows({ changes }: OpeningCorrectionPlan, names: ReadonlyMap<string, string>, decimals: number) {
  return changes.map(({ code, home, ...change }) => {
    const [before, after, difference] = (['before', 'after', 'difference'] as const).map((key) =>
      home ? abroad(change[key], home[key], decimals) : sided(change[key], decimals),
    ) as [string, string, string];
    return { account: labelled(code, names), before, after, difference };
  });
}

export function droppedWords({ changes }: OpeningCorrectionPlan, names: ReadonlyMap<string, string>): readonly string[] {
  return changes
    .filter(({ home, before, after }) => home && before.amount !== '0' && after.amount === '0')
    .map(({ code, before }) => {
      const held = `${formatFigure(before.amount.replace('-', ''), foreignDecimals)} ${before.currency}`;
      return `${labelled(code, names)} held ${held} as booked and holds none now. If it did hold them that day, add the line back.`;
    });
}

export function balancingWords({ unbalanced }: OpeningCorrectionPlan): string {
  return unbalanced ? 'Debits and credits differ, so the difference is on Opening balances.' : '';
}

export function sideWords({ side, file, opening, difference, atHome }: NonNullable<OpeningCorrectionPlan['sides']>[number], decimals: number): string {
  const figure = ({ amount }: Figure, home?: Figure) =>
    home ? `${formatFigure(amount, foreignDecimals)} ${file.currency} (${formatFigure(home.amount, decimals)})` : formatFigure(amount, decimals);
  const [items, account] = side === 'receivable' ? ['invoices', 'receivable'] : ['bills', 'payable'];
  const size = (money: Figure) => ({ ...money, amount: money.amount.replace('-', '') });
  const agree = difference.amount === '0' && (atHome?.difference.amount ?? '0') === '0';
  const apart = agree ? 'They agree.' : `They differ by ${figure(size(difference), atHome && size(atHome.difference))}.`;
  return `The unpaid ${items} carried in add up to ${figure(file, atHome?.file)}, and the new ${account} figure is ${figure(opening, atHome?.opening)}. ${apart}`;
}

export function reconciledWords({ reconciled }: OpeningCorrectionPlan, names: ReadonlyMap<string, string>): string {
  if (!reconciled.length) return '';
  const each = reconciled.map(({ code, date }) => `${code} ${names.get(code) ?? ''} to ${formatDay(date, 0)}`);
  return `These bank reconciliation records will no longer agree with the books: ${each.join(', ')}.`;
}

const day = (date: string | undefined) => (date ? formatDay(date, 0) : 'that day');

const said: Readonly<Record<string, (detail: ErrorDetail, name: (code: string) => string) => string>> = {
  unchanged: () => 'Nothing is changed.',
  no_opening: () => 'No opening balances are booked, so there is nothing to correct.',
  opening_changed: () => 'The opening balances were changed since this page was read. Reload the page.',
  opening_unbooked: () => 'An opening entry is not booked yet. Try again in ten minutes. If it stays so, ask the person who runs the server.',
  reversal_pending: () => 'An earlier opening entry is still being reversed. Try again later.',
  period_locked: ({ value }) =>
    `The books are locked through ${day(value)}, which takes in the day of the opening balances. Open them to before that day in Settings, Close the books, correct, then close them again. Or put the difference right with a journal.`,
  rests_on_it: ({ value = '', on }, name) => {
    const [code = '', ...kind] = value.split(' ');
    return `${name(code)} has a ${kind.join(' ')} on ${day(on)} that rests on the money in another currency it held on the opening day. Take the coding of that entry back first, correct the opening balances, then code it again.`;
  },
  opening_gst_moved: () => 'The GST on unpaid invoices and bills was moved because of what these figures were. Take that move back first, under Opening balances.',
  date_booked_since: () => 'The date stays as it was, because other entries are booked.',
  items_after: () => 'The date stays as it was: an unpaid invoice or bill carried in is dated after the new one.',
  account_stopped: ({ value = '', row }, name) =>
    `${name(value)} is not in use, so ${row === undefined ? 'its opening balance stays' : 'it takes no opening balance'}. Press Use again for it on Settings, Chart of accounts.`,
  bad_reason: () => 'Say why in plain text, in 200 characters or fewer.',
};

export function correctionProblems(error: ApiError, codes: readonly string[], names: ReadonlyMap<string, string>): readonly string[] {
  const name = (code: string) => `${code} ${names.get(code) ?? ''}`.trim();
  return error.details.map((detail) =>
    Object.hasOwn(said, detail.code) ? said[detail.code]!({ value: codes[(detail.row ?? 0) - 2], ...detail }, name) : typedWords(typedProblem(detail, codes, names)),
  );
}

const authenticator = ['code_wrong', 'code_wait', 'not_enrolled', 'authenticator_not_set_up'];

export const aboutCode = ({ details }: ApiError) => details.some(({ code }) => authenticator.includes(code));

export function correctionProblem(error: ApiError, timeZone: string, step: 'load' | 'check' | 'save'): string {
  if (aboutCode(error)) return codeProblem(error, timeZone);
  if (error.details.length) return step === 'load' ? '' : 'Nothing was changed.';
  if (error.status === 403) return 'You are not allowed to do this. Ask an owner of the books.';
  if (step === 'save' && (error.status === 0 || error.status >= 500)) {
    return `We could not tell whether it was corrected. Look at Opening balances to see what the books hold.${error.requestId && ` Reference: ${error.requestId}`}`;
  }
  return codeProblem(error, timeZone);
}
