import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import type { ApiError } from '../api.ts';
import type { TaxElsewhere } from './elsewhere-api.ts';

export type Plan = {
  readonly taking: boolean;
  readonly date: string;
  readonly title: string;
  readonly words: string;
  readonly held: string;
  readonly note: string;
  readonly done: string;
};

const returns = (count: number) => (count === 1 ? '1 return' : `${count} returns`);

export const offered = ({ periods, recorded }: TaxElsewhere) => periods.length > 0 || recorded.length > 0;

function held({ entries, gst }: TaxElsewhere['periods'][number], count: number, decimals: number): string {
  const filed = count === 1 ? 'the one you filed there' : 'the returns you filed there';
  if (!entries) return '';
  const back = gst.amount.startsWith('-');
  const figure = `GST ${formatFigure(back ? gst.amount.slice(1) : gst.amount, decimals)}${back ? ' to get back' : ''}`;
  const [counted, fall, they, them] = entries === 1 ? ['1 entry', 'falls', 'It', 'it'] : [`${entries} entries`, 'fall', 'They', 'they'];
  return `${counted} in these books, ${figure}, ${fall} in these periods. ${they} will be in no return here, so ${them} must be in ${filed}.`;
}

export function plan({ periods, next: after }: TaxElsewhere, through: string, decimals: number): Plan | undefined {
  const at = periods.findIndex(({ end }) => end === through);
  if (at < 0) return undefined;
  const day = (date: string) => formatDay(date, 0);
  const count = at + 1;
  const next = periods[count] ?? after;
  const which = count === 1 ? `the period ending ${day(through)}` : `the ${count} periods ending ${day(periods[0]!.end)} to ${day(through)}`;
  return {
    taking: false,
    date: through,
    title: `Record ${returns(count)} as filed in the old system?`,
    words: `This covers ${which}. No figures are stored.${next ? ` The next return is then the period ending ${day(next.end)}.` : ''}`,
    held: held(periods[at]!, count, decimals),
    note: 'You can take this back until you record a return here for a later period, or a change to one of these.',
    done: `Recorded: ${returns(count)} filed in the old system, up to ${day(through)}.`,
  };
}

export function backPlan({ recorded }: TaxElsewhere, from: string): Plan | undefined {
  const at = recorded.findIndex(({ end }) => end === from);
  if (at < 0) return undefined;
  const day = (date: string) => formatDay(date, 0);
  const count = at + 1;
  const which = count === 1 ? `the period ending ${day(from)} is` : `the ${count} periods ending ${day(from)} to ${day(recorded[0]!.end)} are`;
  return {
    taking: true,
    date: from,
    title: `Take back ${returns(count)} filed in the old system?`,
    words: `After this, ${which} no longer recorded here.`,
    held: `What these books hold in ${count === 1 ? 'this period' : 'these periods'} can go into a return here again, or you can record ${count === 1 ? 'it' : 'them'} as filed there again.`,
    note: '',
    done: `Taken back: ${returns(count)}.`,
  };
}

const refusals: Record<string, string> = {
  unsettled: 'A booking in one of these periods is not in the ledger yet, so nothing was recorded. Try again once it is.',
  filed: 'A return for this period is already recorded. It is listed under Recorded returns.',
  period: 'The GST periods have changed. Choose the period again.',
  period_open: 'This period has not ended yet.',
  after_opening: 'This period began after your opening balances, so it is recorded from these books.',
  later_return: 'A return or a change is recorded here for one of these periods or a later one, so nothing was taken back.',
  not_elsewhere: 'The recorded periods have changed. Choose again.',
  no_role: 'The accounts that hold GST are not all chosen, so nothing was recorded.',
};

export function elsewhereProblem(error: ApiError, taking: boolean): string {
  const known = error.details.find(({ code }) => Object.hasOwn(refusals, code));
  if (known) return refusals[known.code]!;
  if (error.status === 403) return 'You are not allowed to change the recorded returns.';
  if (error.status === 401) return 'Sign in again, then try once more.';
  if (error.status === 0 || error.status >= 500) return 'No clear answer. Look under Recorded returns before trying again.';
  return taking ? 'Nothing was taken back.' : 'Nothing was recorded.';
}
