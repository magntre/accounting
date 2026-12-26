import { dayAfter } from '../dates.ts';
import { refused, type Refused } from '../refusal.ts';
import { yearEnd, type BalanceMonth } from '../reports/years.ts';

export type Late = { lockedThrough?: string; bookOn?: string };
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

export function lateWords({ date, trueDate }: Booking, result: boolean, history: readonly BalanceMonth[]): string[] {
  if (!trueDate) return [];
  const moved = `dated ${trueDate}, booked on ${date}, the first open day: reports up to the day before stay as they are`;
  if (!result || !history.length || yearEnd(trueDate, history) === yearEnd(date, history)) return [moved];
  return [moved, `it counts in the year to ${yearEnd(date, history)}, not in the year to ${yearEnd(trueDate, history)}`];
}
