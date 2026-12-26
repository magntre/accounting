import { dayAfter } from '../dates.ts';
import { refused, type Refused } from '../refusal.ts';
import { yearEnd, type BalanceMonth } from '../reports/years.ts';

export type Late = { lockedThrough?: string; ledgerUnread?: true; bookOn?: string };
export type Booking = { date: string; trueDate: string | null };

export function bookingDay(date: string, { lockedThrough, bookOn }: Late): Booking | Refused {
  if (!lockedThrough || date > lockedThrough) {
    if (bookOn === undefined) return { date, trueDate: null };
    return refused({ code: 'book_on', message: `${date} is open and is booked on that day, so name no other` });
  }
  const open = dayAfter(lockedThrough);
  if (bookOn === open) return { date: open, trueDate: date };
  const code = bookOn === undefined ? 'period_locked' : 'book_on';
  const message = `the books are locked up to ${lockedThrough}: this is booked only when ${open}, the first open day, is named`;
  return refused({ code, message, value: open });
}

export function dayToName(date: string, late: Late): string | undefined {
  if (late.bookOn) return undefined;
  const found = bookingDay(date, late);
  return 'refused' in found ? found.refused[0].value : undefined;
}

export async function onFirstOpenDay<T extends object>(late: Late, run: (late: Late) => Promise<T | Refused>): Promise<T | Refused> {
  const done = await run(late);
  if (late.bookOn || !('refused' in done) || done.refused[0].code !== 'period_locked') return done;
  return run({ ...late, bookOn: done.refused[0].value });
}

export function yearMoved({ date, trueDate }: Booking, result: boolean, history: readonly BalanceMonth[]) {
  if (!trueDate || !result || !history.length) return undefined;
  const [counts, not] = [yearEnd(date, history), yearEnd(trueDate, history)];
  return counts === not ? undefined : { counts, not };
}

export function lateWords(booking: Booking, result: boolean, history: readonly BalanceMonth[]): string[] {
  const { date, trueDate } = booking;
  if (!trueDate) return [];
  const moved = `dated ${trueDate}, booked on ${date}, the first open day: reports up to the day before stay as they are`;
  const years = yearMoved(booking, result, history);
  return years ? [moved, `it counts in the year to ${years.counts}, not in the year to ${years.not}`] : [moved];
}
