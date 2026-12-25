import { InvalidInput } from './invalid-input.ts';

declare const calendarDate: unique symbol;

export type CalendarDate = string & { readonly [calendarDate]: true };

const dayMilliseconds = 86_400_000;

function epochDay(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / dayMilliseconds;
}

function fromEpochDay(day: number): string {
  return new Date(day * dayMilliseconds).toISOString().slice(0, 10);
}

export function parseDate(text: string): CalendarDate {
  const day = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(text) ? epochDay(text) : Number.NaN;
  if (Number.isNaN(day) || fromEpochDay(day) !== text) {
    throw new InvalidInput('invalid-date', 'Not a date this app can use: a real day written as YYYY-MM-DD, no later than 9999-12-31.');
  }
  return text as CalendarDate;
}

export function addDays(date: CalendarDate, days: number): CalendarDate {
  return parseDate(fromEpochDay(epochDay(date) + days));
}

export function addYears(date: CalendarDate, years: number): CalendarDate {
  const year = String(Number(date.slice(0, 4)) + years).padStart(4, '0');
  const monthDay = date.slice(4);
  const leapDay = monthDay === '-02-29' && new Date(Date.UTC(Number(year), 1, 29)).getUTCMonth() !== 1;
  return parseDate(`${year}${leapDay ? '-02-28' : monthDay}`);
}

export function daysFromTo(from: CalendarDate, to: CalendarDate): number {
  return epochDay(to) - epochDay(from) + 1;
}
