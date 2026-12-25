import { addDays, addMonths, parseDate, type CalendarDate } from '../../run/dates.ts';
import { InvalidInput } from '../../run/invalid-input.ts';
import type { Money } from '../../run/money.ts';
import { ruleOn } from '../rules/dated.ts';
import { dueDateRules } from '../rules/due-dates.ts';
import { onWeekend, publicHolidaysFor, weekendHolidayDates } from './public-holidays.ts';

const nationalHolidays = (year: number): readonly CalendarDate[] =>
  publicHolidaysFor({
    year,
    weekendDaysOtherwiseWorked: new Map(weekendHolidayDates(year).map((date) => [date, false])),
    transferAgreed: false,
  }).map(({ date }) => date);

export function employmentInformationDueOn(payDate: CalendarDate): CalendarDate {
  const { closedown, employmentInformationWorkingDays } = ruleOn(dueDateRules, payDate).value;
  const counts = (date: CalendarDate) => {
    const monthDay = date.slice(5);
    if (monthDay >= closedown.fromMonthDay || monthDay <= closedown.toMonthDay) return false;
    if (onWeekend(date)) return false;
    return !nationalHolidays(Number(date.slice(0, 4))).includes(date);
  };
  let due = payDate;
  for (let remaining = employmentInformationWorkingDays; remaining > 0; ) {
    due = addDays(due, 1);
    if (counts(due)) remaining -= 1;
  }
  return due;
}

export type DeductionPayment = {
  readonly frequency: 'monthly' | 'twice-monthly';
  readonly dueOn: CalendarDate;
};

export function deductionPaymentFor(payDate: CalendarDate, precedingYearPayeAndEsct: Money): DeductionPayment {
  const rules = ruleOn(dueDateRules, payDate).value;
  if (precedingYearPayeAndEsct.minor < 0n) {
    throw new InvalidInput('invalid-amount', 'The PAYE and ESCT for the year cannot be below zero.');
  }
  const [year, month, day] = payDate.split('-') as [string, string, string];
  const inMonthAfter = (dueDay: number) =>
    addDays(addMonths(parseDate(`${year}-${month}-01`), 1), dueDay - 1);
  if (precedingYearPayeAndEsct.minor < rules.twiceMonthlyFrom.minor) {
    return { frequency: 'monthly', dueOn: inMonthAfter(rules.monthlyDueDay) };
  }
  if (Number(day) <= rules.firstHalfLastDay) {
    return { frequency: 'twice-monthly', dueOn: parseDate(`${year}-${month}-${rules.firstHalfDueDay}`) };
  }
  const dueDay = month === '12' ? rules.lateDecemberDueDay : rules.secondHalfDueDay;
  return { frequency: 'twice-monthly', dueOn: inMonthAfter(dueDay) };
}
