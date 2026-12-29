import { parseDate, type CalendarDate } from '../../run/dates.ts';
import { holidayRegions, type HolidayRegion } from '../holiday-regions.ts';
import type { DatedTable } from './dated.ts';

export type AnniversaryDays = Readonly<Record<HolidayRegion, CalendarDate>>;

const published = 'https://www.employment.govt.nz/leave-and-holidays/public-holidays/public-holidays-and-anniversary-dates';

function yearRow(year: number, monthDays: Readonly<Record<HolidayRegion, string>>) {
  const value = Object.fromEntries(holidayRegions.map((region) => [region, parseDate(`${year}-${monthDays[region]}`)])) as AnniversaryDays;
  return { from: parseDate(`${year}-01-01`), to: parseDate(`${year}-12-31`), source: published, status: 'final' as const, value };
}

export const anniversaryDays: DatedTable<AnniversaryDays> = {
  missing: 'public-holidays-not-entered',
  rows: [
    yearRow(2026, {
      auckland: '01-26',
      taranaki: '03-09',
      'hawkes-bay': '10-23',
      wellington: '01-19',
      marlborough: '11-02',
      nelson: '02-02',
      canterbury: '11-13',
      'canterbury-south': '09-28',
      westland: '11-30',
      otago: '03-23',
      southland: '04-07',
      'chatham-islands': '11-30',
    }),
    yearRow(2027, {
      auckland: '02-01',
      taranaki: '03-08',
      'hawkes-bay': '10-22',
      wellington: '01-25',
      marlborough: '11-01',
      nelson: '02-01',
      canterbury: '11-12',
      'canterbury-south': '09-27',
      westland: '11-29',
      otago: '03-22',
      southland: '03-30',
      'chatham-islands': '11-29',
    }),
  ],
};
