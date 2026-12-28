import { unrated } from '../rates/rates-texts.ts';
import type { ApiError } from '../api.ts';
import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import type { ImportedFigures, Money, Unsettled } from '../../../../../libs/api/src/routes.ts';

export function figure(money: Money | null, decimals: number | null): string {
  return money ? formatFigure(money.amount, decimals ?? 0) : '';
}

export function today(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function lastMonthEnd(date: string): string {
  const [year, month] = date.split('-').map(Number);
  return new Date(Date.UTC(year!, month! - 1, 0)).toISOString().slice(0, 10);
}

export function yearUpTo(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  const next = new Date(Date.UTC(year!, month! - 1, day! + 1));
  next.setUTCFullYear(next.getUTCFullYear() - 1);
  return next.toISOString().slice(0, 10);
}

export function dayAsked(given: string | undefined): string | undefined {
  return given && /^\d{4}-\d{2}-\d{2}$/.test(given) && !Number.isNaN(Date.parse(given)) ? given : undefined;
}

export function periodAsked(from: string | undefined, to: string | undefined, fallback: string): { from: string; to: string } {
  const end = dayAsked(to) ?? fallback;
  return { from: dayAsked(from) ?? yearUpTo(end), to: end };
}

type Closing = { closedThrough: string | null };

const shutThrough = ({ closedThrough }: Closing, end: string) => (closedThrough !== null && end <= closedThrough ? closedThrough : null);

const closedWords = (through: string) => `The books are closed through ${formatDay(through, 0)}. They can be opened again in Settings, Close the books.`;

type Sources = { imported?: ImportedFigures; converted?: unknown[]; unconverted?: unknown[] };

function movable({ imported, converted, unconverted = [] }: Sources): string {
  if (imported?.amount || imported?.earlier) return 'an import can be withdrawn';
  return converted && converted.length + unconverted.length > 0 ? 'a rate can be added or corrected later' : '';
}

export function standing(report: Closing & Sources & { final: boolean }, end: string, of: 'day' | 'period'): string {
  if (report.final) return `Final: the ledger takes no more entries for this ${of}.`;
  const through = shutThrough(report, end);
  if (!through) return 'These figures may still change.';
  const reason = movable(report);
  return reason ? `${closedWords(through)} These figures may still change: ${reason}.` : closedWords(through);
}

export function closedNote(report: Closing & { final?: boolean }, end?: string): string {
  const inTitle = end !== undefined && !report.final && shutThrough(report, end) !== null;
  return report.closedThrough && !inTitle ? closedWords(report.closedThrough) : '';
}

const hopeless = ['date', 'range', 'before_opening', 'opening_split', 'no_balance_date', 'no_books', 'no_account', 'too_large', 'too_many_months', 'too_large_for_months', 'no_months_in_imported_year', 'no_role', 'not_year_end'];

export function worthRetrying(error: ApiError): boolean {
  return error.status !== 403 && error.code !== 'reports_not_set_up' && !error.details.some(({ code }) => hopeless.includes(code));
}

export function unsettledNotes({ count, postings }: Unsettled, where = 'these figures', pointer = ' See Refused bookings, from Summary.'): { refused: string; waiting: string } {
  const inState = (wanted: string) => postings.filter(({ state }) => state === wanted).length;
  const refused = inState('refused');
  const differing = inState('conflicted');
  const all = count <= postings.length;
  const bookings = (number: number) => `${number} ${number === 1 ? 'booking' : 'bookings'}`;
  const be = (number: number) => (number === 1 ? 'is' : 'are');
  if (refused + differing > 0) {
    const rest = count - refused - differing;
    const least = all ? '' : 'At least ';
    const faults = [
      refused ? `${least}${bookings(refused)} refused by the ledger ${be(refused)} not in ${where}.${pointer}` : '',
      differing ? `${least}${bookings(differing)} ${differing === 1 ? 'differs' : 'differ'} from what the ledger already holds. Check the books before entering ${differing === 1 ? 'it' : 'them'} again.` : '',
    ];
    return {
      refused: faults.filter(Boolean).join(' '),
      waiting: all && rest > 0 ? `${rest} more ${rest === 1 ? 'booking' : 'bookings'} ${be(rest)} still on the way to the ledger and not in ${where} yet.` : '',
    };
  }
  if (!all) return { refused: `${bookings(count)} are not in ${where}. Not all of them could be checked for a refusal.`, waiting: '' };
  return { refused: '', waiting: count ? `${bookings(count)} ${be(count)} still on the way to the ledger and not in ${where} yet.` : '' };
}

export function positionProblem(error: ApiError): string {
  const refused = (given: string) => error.details.find(({ code }) => code === given);
  if (refused('no_rate')) {
    const missing = unrated(error.details);
    return `There is no exchange rate for ${missing?.join(' or ') || 'a currency held or owed'} on this day or the few days before it. Choose another day, or add the rate in Settings, Exchange rates.`;
  }
  if (refused('too_large')) return 'A value is too large to work out at this day. Ask the person who runs the server.';
  return reportProblem(error);
}

export function reportProblem(error: ApiError, chosen = true): string {
  const refused = (given: string) => error.details.some(({ code }) => code === given);
  if (refused('too_many_months')) return 'A column for each month covers at most 12 months. Choose a shorter period.';
  if (refused('too_large_for_months')) return 'The books are too large for a column for each month. Untick it and press Show.';
  if (refused('no_months_in_imported_year')) return 'An imported year has no figures for each month. Untick the column for each month and press Show.';
  if (refused('no_books')) return 'The books are not set up yet.';
  if (refused('no_account')) return 'There is no account with this code.';
  if (refused('date')) return 'This is not a date the books can use. Choose another date.';
  if (refused('range')) return 'Choose a period of at most ten years that does not end before it starts.';
  if (refused('before_opening')) return 'The books were not open yet then. Choose a later date.';
  if (refused('opening_split')) return 'This period splits the opening balances. Start at the start of that financial year, or after the opening date.';
  if (refused('no_balance_date') && !chosen) return 'The books have no balance date yet, so the current financial year is not known. Choose From and To, then press Show.';
  if (refused('no_balance_date')) return 'The books have no balance date yet, so this period cannot be shown. A period within one financial year may work.';
  if (refused('too_large')) return 'Too many documents are open to list at this day. Choose an earlier date.';
  if (refused('page_token')) return 'The list has to be read again from the start. Press Show.';
  if (error.status === 403) return 'You are not allowed to see this report.';
  if (error.code === 'reports_not_set_up') return 'Reports are not set up on this server.';
  if (error.status === 503) return 'The ledger did not answer in time. Try again.';
  if (error.code === 'unreadable') return 'The file could not be read again. Choose it again, then compare.';
  if (error.status === 0) return 'The app is not answering. Check your connection.';
  return 'The report could not be loaded.';
}
