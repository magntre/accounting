import { parseDate, type CalendarDate } from '../../run/dates.ts';
import type { Dated, DatedTable } from './dated.ts';

export type MovableHolidays = {
  readonly goodFriday: CalendarDate;
  readonly easterMonday: CalendarDate;
  readonly sovereignsBirthday: CalendarDate;
  readonly labourDay: CalendarDate;
};

const holidaysAct = 'https://www.legislation.govt.nz/act/public/2003/0129/latest/whole.html';
const matarikiAct = 'https://www.legislation.govt.nz/act/public/2022/0014/latest/whole.html';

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
    yearRow(2026, holidaysAct, movable('2026-04-03', '2026-04-06', '2026-06-01', '2026-10-26')),
    yearRow(2027, holidaysAct, movable('2027-03-26', '2027-03-29', '2027-06-07', '2027-10-25')),
    yearRow(2028, holidaysAct, movable('2028-04-14', '2028-04-17', '2028-06-05', '2028-10-23')),
  ],
};

export const matariki: DatedTable<CalendarDate> = {
  missing: 'public-holidays-not-entered',
  rows: [yearRow(2026, matarikiAct, parseDate('2026-07-10')), yearRow(2027, matarikiAct, parseDate('2027-06-25')), yearRow(2028, matarikiAct, parseDate('2028-07-14'))],
};
