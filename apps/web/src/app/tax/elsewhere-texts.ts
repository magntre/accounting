import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import type { ApiError } from '../api.ts';
import type { TaxElsewhere } from './elsewhere-api.ts';

export type Plan = { readonly through: string; readonly title: string; readonly words: string; readonly held: string; readonly done: string };

const returns = (count: number) => (count === 1 ? '1 return' : `${count} returns`);

export const offered = ({ periods }: TaxElsewhere) => periods.length > 0;

function held({ entries, gst }: TaxElsewhere['periods'][number], decimals: number): string {
  if (!entries) return '';
  const back = gst.amount.startsWith('-');
  const figure = `GST ${formatFigure(back ? gst.amount.slice(1) : gst.amount, decimals)}${back ? ' to get back' : ''}`;
  const [count, fall, they, them] = entries === 1 ? ['1 entry', 'falls', 'It', 'it'] : [`${entries} entries`, 'fall', 'They', 'they'];
  return `${count} in these books, ${figure}, ${fall} in these periods. ${they} will be in no return here, so ${them} must be in the one you filed there.`;
}

export function plan({ periods, next: after }: TaxElsewhere, through: string, decimals: number): Plan | undefined {
  const at = periods.findIndex(({ end }) => end === through);
  if (at < 0) return undefined;
  const day = (date: string) => formatDay(date, 0);
  const count = at + 1;
  const next = periods[count] ?? after;
  const which = count === 1 ? `the period ending ${day(through)}` : `the ${count} periods ending ${day(periods[0]!.end)} to ${day(through)}`;
  return {
    through,
    title: `Record ${returns(count)} as filed in the old system?`,
    words: `This covers ${which}. No figures are stored.${next ? ` The next return is then the period ending ${day(next.end)}.` : ''}`,
    held: held(periods[at]!, decimals),
    done: `Recorded: ${returns(count)} filed in the old system, up to ${day(through)}.`,
  };
}

const refusals: Record<string, string> = {
  unsettled: 'A booking in one of these periods is not in the ledger yet, so nothing was recorded. Try again once it is.',
  filed: 'A return for this period is already recorded. It is listed under Recorded returns.',
  period: 'The GST periods have changed. Choose the period again.',
  period_open: 'This period has not ended yet.',
  after_opening: 'This period began after your opening balances, so it is recorded from these books.',
  no_role: 'The accounts that hold GST are not all chosen, so nothing was recorded.',
};

export function elsewhereProblem(error: ApiError): string {
  const known = error.details.find(({ code }) => Object.hasOwn(refusals, code));
  if (known) return refusals[known.code]!;
  if (error.status === 403) return 'You are not allowed to record a return.';
  if (error.status === 401) return 'Sign in again, then record it.';
  if (error.status === 0 || error.status >= 500) return 'No clear answer. Look under Recorded returns before trying again.';
  return 'Nothing was recorded.';
}
