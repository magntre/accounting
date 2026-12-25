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

export function addMonths(date: CalendarDate, months: number): CalendarDate {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const total = year * 12 + month - 1 + months;
  const toYear = Math.floor(total / 12);
  const toMonth = total - toYear * 12;
  const lastDay = new Date(Date.UTC(toYear, toMonth + 1, 0)).getUTCDate();
  const parts = [String(toYear).padStart(4, '0'), String(toMonth + 1).padStart(2, '0'), String(Math.min(day, lastDay)).padStart(2, '0')];
  return parseDate(parts.join('-'));
}

export function addYears(date: CalendarDate, years: number): CalendarDate {
  return addMonths(date, years * 12);
}

export function weekday(date: CalendarDate): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export function daysFromTo(from: CalendarDate, to: CalendarDate): number {
  return epochDay(to) - epochDay(from) + 1;
}
