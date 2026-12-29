import { InvalidInput } from '../../../../libs/payroll-nz/src/run/invalid-input.ts';
import { parseNzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import type { CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { PayRun } from '../../../../libs/payroll-nz/src/nz/calc/pay-run.ts';
import type { PayFrequency } from '../../../../libs/payroll-nz/src/nz/rules/paye.ts';
import { dateOf, decimalOf, none, readLines, textOf, within, type Line } from '../records/cells.ts';
import { readTime } from '../views/time.ts';

export const termsColumns = [
  'employee',
  'role',
  'start',
  'dated',
  'pay_fixed_by',
  'rate',
  'rate_per',
  'overtime_rate',
  'pay_cycle',
  'work_pattern',
  'week_days',
  'day_hours',
  'agreed_by',
  'agreed_on',
  'holiday_region',
] as const;

type Column = (typeof termsColumns)[number];

const fixedBy: readonly PayRun['payFixedBy'][] = ['hour-or-piece', 'day', 'week', 'other'];
const ratePers = ['hour', 'day', 'week', 'fortnight', 'four-weeks', 'month', 'year'] as const;
export const payCycles: readonly PayFrequency[] = ['weekly', 'fortnightly', 'four-weekly', 'monthly'];
const holidayRegions = [
  'auckland',
  'taranaki',
  'hawkes-bay',
  'wellington',
  'marlborough',
  'nelson',
  'canterbury',
  'canterbury-south',
  'westland',
  'otago',
  'southland',
  'chatham-islands',
] as const;
const weekdays = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export const notSpecified = 'not-specified';
const mostRateCents = 999_999_999n;

export type Terms = {
  readonly row: number;
  readonly employee: string;
  readonly role: string;
  readonly starts: CalendarDate;
  readonly dated: CalendarDate;
  readonly payFixedBy: PayRun['payFixedBy'];
  readonly rateCents: bigint;
  readonly ratePer: (typeof ratePers)[number];
  readonly overtimeRateCents: bigint | null;
  readonly payCycle: PayFrequency;
  readonly workPattern: string;
  readonly weekDays: bigint | null;
  readonly daySeconds: bigint | null;
  readonly agreedBy: string | null;
  readonly agreedOn: CalendarDate | null;
  readonly holidayRegion: (typeof holidayRegions)[number];
};

function oneOf<Value extends string>({ cell, bad }: Line<Column>, column: Column, known: readonly Value[]): Value | undefined {
  const value = known.find((one) => one === cell(column));
  if (!value) bad(column, `is one of ${known.join(', ')}`);
  return value;
}

function rateOf({ cell, bad }: Line<Column>, column: 'rate' | 'overtime_rate'): bigint | undefined {
  try {
    const { minor } = parseNzd(cell(column));
    if (minor > 0n && minor <= mostRateCents) return minor;
    bad(column, 'is more than 0 and at most 9999999.99');
  } catch (error) {
    if (!(error instanceof InvalidInput)) throw error;
    bad(column, error.message);
  }
  return undefined;
}

function patternOf({ cell, bad }: Line<Column>): string | undefined {
  const text = cell('work_pattern');
  if (text === notSpecified) return text;
  const days = new Map<string, bigint>();
  for (const part of text.split(/ +/)) {
    const [day = '', hours = '', ...rest] = part.split('=');
    const worked = within(hours, 24n);
    if (rest.length || !weekdays.some((known) => known === day) || days.has(day) || worked === undefined) {
      bad('work_pattern', `is ${notSpecified}, or days with their hours such as "mon=8 tue=7.5"`);
      return undefined;
    }
    days.set(day, worked);
  }
  return weekdays.flatMap((day) => (days.has(day) ? [`${day}=${decimalOf(days.get(day)!)}`] : [])).join(' ');
}

function agreedNumber({ cell, bad }: Line<Column>, column: Column, most: bigint): bigint | null | undefined {
  if (cell(column) === none) return null;
  const value = within(cell(column), most);
  if (value === undefined) bad(column, `is ${none}, or more than 0 and at most ${most} with at most two decimals`);
  return value;
}

function agreedDay({ cell, bad }: Line<Column>): bigint | null | undefined {
  if (cell('day_hours') === none) return null;
  const time = readTime(cell('day_hours'));
  if (time && 'seconds' in time && time.seconds > 0n) return time.seconds;
  bad('day_hours', `is ${none}, or more than 0 and at most 24 hours in whole minutes, such as 7.5 or 7:20`);
  return undefined;
}

export function readTerms(text: string, today: CalendarDate): { values: readonly Terms[] } | { refused: readonly string[] } {
  return readLines(text, termsColumns, 'terms', (line): Terms | undefined => {
    const { row, cell, bad } = line;
    const employee = textOf(line, 'employee', 20);
    const role = textOf(line, 'role', 100);
    const starts = dateOf(line, 'start');
    const dated = dateOf(line, 'dated');
    const payFixedBy = oneOf(line, 'pay_fixed_by', fixedBy);
    const rateCents = rateOf(line, 'rate');
    const ratePer = oneOf(line, 'rate_per', ratePers);
    const overtimeRateCents = cell('overtime_rate') === none ? null : rateOf(line, 'overtime_rate');
    const payCycle = oneOf(line, 'pay_cycle', payCycles);
    const workPattern = patternOf(line);
    const weekDays = agreedNumber(line, 'week_days', 7n);
    const daySeconds = agreedDay(line);
    const agreed = cell('week_days') !== none || cell('day_hours') !== none;
    for (const column of ['agreed_by', 'agreed_on'] as const) {
      if ((cell(column) !== none) !== agreed) bad(column, `is given with week_days or day_hours, and ${none} without both`);
    }
    const agreedBy = agreed ? textOf(line, 'agreed_by', 100) : null;
    const agreedOn = agreed ? dateOf(line, 'agreed_on') : null;
    const holidayRegion = oneOf(line, 'holiday_region', holidayRegions);
    if (starts === undefined || dated === undefined || rateCents === undefined || overtimeRateCents === undefined) return undefined;
    if (!payFixedBy || !ratePer || !payCycle || !holidayRegion || workPattern === undefined) return undefined;
    if (weekDays === undefined || daySeconds === undefined || agreedOn === undefined) return undefined;
    if ((payFixedBy === 'hour-or-piece') !== (ratePer === 'hour')) {
      bad('rate_per', 'is hour when pay_fixed_by is hour-or-piece, and only then: piece rates are not taken yet');
    }
    if (overtimeRateCents !== null && ratePer !== 'hour') bad('overtime_rate', `is ${none} unless rate_per is hour`);
    if (agreedOn && agreedOn > today) bad('agreed_on', 'is after today');
    return {
      row,
      employee,
      role,
      starts,
      dated,
      payFixedBy,
      rateCents,
      ratePer,
      overtimeRateCents,
      payCycle,
      workPattern,
      weekDays,
      daySeconds,
      agreedBy,
      agreedOn,
      holidayRegion,
    };
  });
}
