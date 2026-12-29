import { formatDay } from '../../../../../libs/web/src/format.ts';
import type { Money, NewYearEndLine, YearEnd, YearEndLook } from '../../../../../libs/api/src/routes.ts';
import type { ApiError } from '../api.ts';
import { typedAmount } from '../bank/parts-draft.ts';
import { closedNote, dayAsked, figure, reportProblem, standing, uncodedNote, unsettledNotes } from './report-texts.ts';
import { otherBalances } from './statement.ts';

const looks: Record<YearEndLook['key'], string> = {
  no_report_line: 'No report line is chosen for this account, so it is in the box for its type. Choose its line in Settings, Report lines.',
  general_line: 'This bank account has the general line for its type chosen, so it is not in the box for bank money. In Settings, Report lines, take the choice off or choose its line.',
  netted: 'One entry both adds to and takes from fixed assets, and this is the account taken from. Check what box 54 holds of it.',
  credited: 'Money came back or was moved out of this account.',
  earlier_reversed: 'An entry of an earlier year was reversed on this account in this one.',
  other_currency: 'Entries on this account in another currency are not in its box.',
  opened_in_year: 'The books start inside this year, so additions, dividends and drawings are not filled from them. Type them.',
  opened_with_figures: 'The books start inside this year, so additions, dividends and drawings are not filled from them. Type them.',
  imported_year: 'This year holds imported figures, so additions, dividends and drawings are not filled from the books. Type them.',
  exceptional: 'An exceptional item takes more out of this account than it holds, or the account is no longer in boxes 2 to 24. Remove the line and add it again.',
  not_depreciated: 'No depreciation is booked on this fixed asset in this year, so box 13 holds none for it. Depreciation is booked as a journal.',
  no_closing_value: 'Foreign balances could not be valued at the end of the year.',
  closing_value_later: 'Foreign balances are valued at the end of the year once it has ended.',
  uncoded: 'Bank lines of this year are not coded yet, so their money is not in these figures.',
};

const listed = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

const movementBoxes = ['54', '56', '57'];

function toCheck(report: YearEnd, { key, account }: YearEndLook): string {
  if (key !== 'credited' && key !== 'earlier_reversed') return '';
  const held = report.boxes.find(({ box, accounts }) => movementBoxes.includes(box) && accounts.some(({ code }) => code === account?.code));
  return held ? ` Check box ${held.box} for it.` : ` Check boxes ${listed(movementBoxes)} for it.`;
}

function booksStart(day: string, key: YearEndLook['key']): string {
  const before =
    key === 'opened_with_figures'
      ? 'The opening balances hold income and expenses from before that: do not add those again, only check that they are complete.'
      : 'Income and expenses before that are not here: add them from your old records.';
  return `These books start on ${formatDay(day, 0)}. ${before} Additions, dividends and drawings are not filled from them: type them.`;
}

function unchosenNote({ look }: YearEnd): string {
  const count = look.filter(({ key }) => key === 'no_report_line').length;
  if (!count) return '';
  const [accounts, have, each] = count === 1 ? ['account', 'has', 'it has one'] : ['accounts', 'have', 'each has one'];
  return `${count} ${accounts} with figures ${have} no report line chosen. Until ${each}, boxes may be wrong, also one that reads 0.00.`;
}

export type TypedView = {
  to: string;
  decimals: number;
  boxes: { box: string; name: string }[];
  lines: { id: string; box: string; label: string; amount: string; account: string; counted: boolean }[];
  exceptional: { box: string; accounts: { code: string; name: string }[] };
};

const typedProblems = new Map(Object.entries({
  id_used: 'That line was not added. Press Add line again.',
  box_not_typed: 'That box is not one you type.',
  label: 'Say what it is, in at most 100 characters.',
  amount: 'That amount is too large.',
  negative: 'This box takes no amount below zero.',
  account: 'Choose the account the amount comes out of.',
  over: 'No more than the account holds can be taken out of it.',
  box_filled: 'The books fill that box for this year. Press Show to read the year again.',
  too_many_lines: 'This year already holds as many typed lines as it can, removed ones counted.',
  no_line: 'That line is not there any more. Press Show to read the year again.',
}));

export function typedLine({ id, to, box, label, amount, account }: NewYearEndLine, decimals: number): NewYearEndLine | string {
  const minor = typedAmount(amount, decimals);
  if (minor === undefined) return `Write the amount as a number${decimals ? ` with at most ${decimals} decimals` : ' with no decimals'}.`;
  if (!label.trim()) return typedProblems.get('label')!;
  return { id, to, box, label: label.trim(), amount: String(minor), ...(account && { account }) };
}

export function typedProblem(error: ApiError): string {
  const known = error.details.map(({ code }) => typedProblems.get(code)).find(Boolean);
  return known ?? yearEndProblem(error);
}

export function yearEndView(report: YearEnd, today: string) {
  const decimals = report.decimals ?? 0;
  const shown = (money: Money) => figure(money, decimals);
  const off = report.checks.filter(({ difference }) => difference.amount !== '0');
  const disagrees = {
    profit: 'The net profit of the boxes differs from the profit and loss by',
    balance: 'Total assets less total liabilities differs from owners’ equity by',
  };
  const unsettled = unsettledNotes(report.unsettled);
  const typedBoxes = report.boxes.filter(({ typed }) => typed);
  const empty = report.boxes.filter(({ amount }) => amount === null).map(({ box }) => box);
  const day = (date: string) => formatDay(date, 0);
  return {
    title: `The year from ${day(report.from)} to ${day(report.to)}. ${standing(report, report.to, 'period')}`,
    form: `The boxes of the ${report.form.name}, ${report.form.edition} edition. Amounts in ${report.currency}${report.decimals === null ? ', in the smallest unit' : ''}.`,
    empty: empty.length ? `Not filled from these books: ${empty.length === 1 ? 'box' : 'boxes'} ${listed(empty)}. Empty does not mean zero. Work ${empty.length === 1 ? 'it' : 'them'} out yourself${typedEnding(report)}` : '',
    unchosen: unchosenNote(report),
    warnings: [
      report.to >= today ? 'This year has not ended. These are the figures so far, not those of the whole year.' : '',
      ...off.map(({ key, difference }) => `${disagrees[key]} ${shown(difference)}. Do not use these figures until this is explained.`),
      report.changedWhileReading ? 'Something was booked while this was read. Press Show to read it again.' : '',
      unsettled.refused,
    ].filter(Boolean),
    notes: [
      unsettled.waiting,
      closedNote(report, report.to),
      report.imported?.amount ? 'These figures hold figures from an imported file, not proved against the books.' : '',
      report.oneMoment ? '' : 'The accounts were read one by one, so something booked meanwhile may be in only part of these figures.',
      off.length ? '' : 'Checked: the net profit of the boxes agrees with the profit and loss, and assets less liabilities agree with equity.',
    ].filter(Boolean),
    look: report.look.map((item) => {
      const { key, account, why, day: starts, lines } = item;
      const said = lines ? uncodedNote(lines, 'up to the end of this year') : starts ? booksStart(starts, key) : `${looks[key] ?? key}${toCheck(report, item)}`;
      return {
        key: `${key} ${account?.code ?? ''}`,
        code: account?.code ?? '',
        name: account ? `${account.code} ${account.name}` : '',
        text: why ? `${said.replace(/\.$/, '')}: ${why}.` : said,
      };
    }),
    typed: {
      to: report.to,
      decimals,
      boxes: typedBoxes.map(({ box, name }) => ({ box, name: `${box} ${name}` })),
      lines: report.typed.map(({ id, box, label, amount, account }) => ({
        id,
        box,
        label,
        amount: shown(amount),
        account: account ? `${account.code} ${account.name}` : '',
        counted: typedBoxes.some((each) => each.box === box),
      })),
      exceptional: {
        box: report.exceptional.box,
        accounts: report.exceptional.accounts.map((held) => ({ code: held.code, name: `${held.code} ${held.name}, ${shown(held.amount)} in box ${held.box}` })),
      },
    },
    boxes: report.boxes.map(({ box, name, amount, accounts, typed }) => ({
      box,
      name,
      typed: !!typed,
      amount: amount ? shown(amount) : 'Not filled',
      filled: amount !== null,
      accounts: accounts.map((held) => ({ code: held.code, name: [held.code, held.name].filter(Boolean).join(' '), amount: shown(held.amount) })),
    })),
    foreign: (report.foreign ?? []).map((held) => ({
      key: `${held.kind} ${held.code} ${held.currency}`,
      name: `${held.code} ${held.name}`,
      balance: `${figure(held.balance, held.decimals)} ${held.currency}`,
      carried: shown(held.carried),
      value: shown(held.value),
    })),
    unconverted: otherBalances(report.unconverted, ''),
  };
}

export function yearEndProblem(error: ApiError): string {
  const refusal = error.details.find(({ code }) => code === 'not_year_end');
  if (refusal) {
    const end = dayAsked(refusal.value);
    return `That day does not end a financial year.${end ? ` The year holding it ends on ${formatDay(end, 0)}.` : ' Choose your balance date.'}`;
  }
  if (error.details.some(({ code }) => code === 'no_balance_date')) return 'The books have no balance date yet, so the financial year is not known.';
  return reportProblem(error);
}

export const typedEnding = (report: Pick<YearEnd, 'boxes'>): string => {
  const empty = report.boxes.filter(({ amount }) => amount === null);
  const typable = empty.filter(({ typed }) => typed).length;
  if (!typable) return '.';
  if (typable < empty.length) return ', and type those you can below.';
  return ` and type ${empty.length === 1 ? 'it' : 'them'} below.`;
};
