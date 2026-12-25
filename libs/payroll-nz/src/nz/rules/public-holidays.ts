import { parseDate, type CalendarDate } from '../../run/dates.ts';
import type { Dated, DatedTable } from './dated.ts';

export type MovableHolidays = {
  readonly goodFriday: CalendarDate;
  readonly easterMonday: CalendarDate;
  readonly sovereignsBirthday: CalendarDate;
  readonly labourDay: CalendarDate;
};

const holidaysAct = 'https://www.legislation.govt.nz/act/public/2003/0129/latest/whole.html';
const matarikiDates = 'https://www.mbie.govt.nz/assets/matariki-dates-2022-to-2052-matariki-advisory-group.pdf';

function yearRow<T>(year: number, source: string, value: T): Dated<T> {
  return { from: parseDate(`${year}-01-01`), to: parseDate(`${year}-12-31`), source, status: 'final', value };
}

function movable(goodFriday: string, easterMonday: string, sovereignsBirthday: string, labourDay: string): MovableHolidays {
  return {
    goodFriday: parseDate(goodFriday),
    easterMonday: parseDate(easterMonday),
    sovereignsBirthday: parseDate(sovereignsBirthday),
    labourDay: parseDate(labourDay),
  };
}

export const movableHolidays: DatedTable<MovableHolidays> = {
  missing: 'public-holidays-not-entered',
  rows: [
    yearRow(2027, holidaysAct, movable('2027-03-26', '2027-03-29', '2027-06-07', '2027-10-25')),
    yearRow(2028, holidaysAct, movable('2028-04-14', '2028-04-17', '2028-06-05', '2028-10-23')),
  ],
};

export const matariki: DatedTable<CalendarDate> = {
  missing: 'public-holidays-not-entered',
  rows: [yearRow(2027, matarikiDates, parseDate('2027-06-25')), yearRow(2028, matarikiDates, parseDate('2028-07-14'))],
};
