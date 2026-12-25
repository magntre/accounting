import { addDays, parseDate, weekday, type CalendarDate } from '../../run/dates.ts';
import { InvalidInput } from '../../run/invalid-input.ts';
import { nzd, type Money } from '../../run/money.ts';
import { Refusal } from '../refusals.ts';
import { ruleOn } from '../rules/dated.ts';
import { matariki, movableHolidays } from '../rules/public-holidays.ts';
import { sixtiethsOfCents, type WorkDay } from './daily-pay.ts';
import { roundedUp } from './earnings.ts';
import { leaveRulesFor, type LeaveTiming } from './leave-timing.ts';

export type PublicHoliday = { readonly name: string; readonly date: CalendarDate };

export type HolidayCalendar = {
  readonly year: number;
  readonly weekendDaysOtherwiseWorked: ReadonlyMap<CalendarDate, boolean>;
  readonly provinceAnniversary?: CalendarDate;
  readonly transferAgreed: boolean;
};

const saturday = 6;
const sunday = 0;

const summerHolidays = [
  ['New Year’s Day', '01-01'],
  ['2 January', '01-02'],
  ['Christmas Day', '12-25'],
  ['Boxing Day', '12-26'],
] as const;

const mondayHolidays = [
  ['Waitangi Day', '02-06'],
  ['ANZAC Day', '04-25'],
] as const;

export const onWeekend = (date: CalendarDate) => weekday(date) === saturday || weekday(date) === sunday;

export function weekendHolidayDates(year: number): readonly CalendarDate[] {
  return [...summerHolidays, ...mondayHolidays]
    .map(([, monthDay]) => parseDate(`${year}-${monthDay}`))
    .filter(onWeekend)
    .sort();
}

export function publicHolidaysFor(calendar: HolidayCalendar): readonly PublicHoliday[] {
  if (calendar.transferAgreed) throw new Refusal('public-holiday-transfer');
  const { year, provinceAnniversary } = calendar;
  const newYear = parseDate(`${year}-01-01`);
  const moving = ruleOn(movableHolidays, newYear).value;
  if (provinceAnniversary && !provinceAnniversary.startsWith(`${year}-`)) {
    throw new InvalidInput('invalid-leave', 'The provincial anniversary given is not in the year asked for.');
  }
  const moved = (holidays: typeof summerHolidays | typeof mondayHolidays, daysFromSunday: number): PublicHoliday[] =>
    holidays.map(([name, monthDay]) => {
      const date = parseDate(`${year}-${monthDay}`);
      if (!onWeekend(date)) return { name, date };
      const worked = calendar.weekendDaysOtherwiseWorked.get(date);
      if (worked === undefined) {
        throw new InvalidInput('invalid-leave', `Decide first whether ${date} would otherwise be a working day.`);
      }
      return { name, date: worked ? date : addDays(date, weekday(date) === saturday ? 2 : daysFromSunday) };
    });
  const all: readonly PublicHoliday[] = [
    ...moved(summerHolidays, 2),
    ...moved(mondayHolidays, 1),
    { name: 'Good Friday', date: moving.goodFriday },
    { name: 'Easter Monday', date: moving.easterMonday },
    { name: 'Sovereign’s Birthday', date: moving.sovereignsBirthday },
    { name: 'Matariki', date: ruleOn(matariki, newYear).value },
    { name: 'Labour Day', date: moving.labourDay },
    ...(provinceAnniversary ? [{ name: 'Anniversary day', date: provinceAnniversary }] : []),
  ];
  return all
    .filter((holiday, index) => all.findIndex(({ date }) => date === holiday.date) === index)
    .sort((one, other) => (one.date < other.date ? -1 : 1));
}

export type Attendance =
  | { readonly kind: 'did-not-work' }
  | { readonly kind: 'worked'; readonly time: WorkDay; readonly otherPay: Money }
  | { readonly kind: 'worked-on-average-daily-pay'; readonly portion: Money; readonly withPenalRates: Money | 'cannot-be-determined' }
  | { readonly kind: 'on-call-not-called'; readonly hadNoWholeHoliday: boolean }
  | { readonly kind: 'was-to-work-but-sick-bereaved-or-affected-by-family-violence' };

export type PublicHolidayDay = LeaveTiming & {
  readonly otherwiseWorking: boolean;
  readonly worksOnlyOnPublicHolidays: boolean;
  readonly dayPay: Money;
  readonly attendance: Attendance;
};

export function publicHolidayEntitlement(day: PublicHolidayDay): { readonly pay: Money; readonly alternativeHoliday: boolean } {
  leaveRulesFor(day);
  const { attendance, otherwiseWorking, dayPay } = day;
  if (dayPay.minor < 0n) throw new InvalidInput('invalid-leave', 'The pay for a day cannot be negative.');
  const earnsAlternative = otherwiseWorking && !day.worksOnlyOnPublicHolidays;
  if (attendance.kind === 'worked') {
    return { pay: payForWorking(attendance.time, attendance.otherPay), alternativeHoliday: earnsAlternative };
  }
  if (attendance.kind === 'worked-on-average-daily-pay') {
    return { pay: payForWorkingOnAverage(attendance.portion, attendance.withPenalRates), alternativeHoliday: earnsAlternative };
  }
  const restricted = attendance.kind === 'on-call-not-called' && attendance.hadNoWholeHoliday;
  return { pay: otherwiseWorking ? dayPay : nzd(0n), alternativeHoliday: restricted && earnsAlternative };
}

function payForWorking(time: WorkDay, otherPay: Money): Money {
  const { ordinary, penal } = sixtiethsOfCents(time, otherPay);
  const timeAndAHalf = roundedUp(ordinary * 3n, 120n);
  const withPenalRates = roundedUp(ordinary + penal, 60n);
  return nzd(timeAndAHalf > withPenalRates ? timeAndAHalf : withPenalRates);
}

function payForWorkingOnAverage(portion: Money, withPenalRates: Money | 'cannot-be-determined'): Money {
  if (withPenalRates === undefined) {
    throw new InvalidInput('invalid-leave', 'Give the relevant daily pay for the time worked, or say that it cannot be determined.');
  }
  const relevant = withPenalRates === 'cannot-be-determined' ? 0n : withPenalRates.minor;
  if (portion.minor < 0n || relevant < 0n) throw new InvalidInput('invalid-leave', 'The pay for a day cannot be negative.');
  const timeAndAHalf = roundedUp(portion.minor * 3n, 2n);
  return nzd(timeAndAHalf > relevant ? timeAndAHalf : relevant);
}

export type AlternativeHoliday = LeaveTiming & {
  readonly takenOn: CalendarDate;
  readonly otherwiseWorking: boolean;
  readonly publicHolidays: readonly PublicHoliday[];
  readonly dayPay: Money;
};

export function alternativeHolidayPay(holiday: AlternativeHoliday): Money {
  leaveRulesFor(holiday);
  const { takenOn, otherwiseWorking, publicHolidays, dayPay } = holiday;
  if (!otherwiseWorking || publicHolidays.some(({ date }) => date === takenOn)) {
    throw new InvalidInput('invalid-leave', 'An alternative holiday is taken on a day that would otherwise be worked and is not a public holiday.');
  }
  if (dayPay.minor < 0n) throw new InvalidInput('invalid-leave', 'The pay for a day cannot be negative.');
  return dayPay;
}
