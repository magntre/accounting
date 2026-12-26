import { addDays, addMonths, daysFromTo, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { nzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import { annualHolidayPay } from '../../../../libs/payroll-nz/src/nz/calc/annual-holiday.ts';
import { roundedUp } from '../../../../libs/payroll-nz/src/nz/calc/earnings.ts';
import { completedOn, leaveRulesFor } from '../../../../libs/payroll-nz/src/nz/calc/leave-timing.ts';
import type { Earning } from '../../../../libs/payroll-nz/src/nz/calc/pay-run.ts';
import type { Employed, Terms } from './assemble.ts';
import { hoursOfTheDay, otherwiseWorking, timingOf, type Paying } from './day-pay.ts';
import { holidayDates, type Holidays } from './holidays.ts';
import { minutesOf } from './minutes.ts';
import { holidayPayHistory } from './past.ts';

const weeksEarnedAYear = 4n;
const longestBreakLookedAt = 14;

const daysBetween = (first: CalendarDate, last: CalendarDate) => Math.max(0, daysFromTo(first, last) - 2);

function oneHoliday(employed: Employed, earlier: CalendarDate, later: CalendarDate, { today }: Paying): boolean | string {
  const length = daysBetween(earlier, later);
  if (length > longestBreakLookedAt) return false;
  const between = Array.from({ length }, (_, index) => addDays(earlier, index + 1));
  const holidays = holidayDates(employed, { from: earlier, to: later }, today);
  if (typeof holidays === 'string') return holidays;
  const answers = between.filter((date) => !holidays.includes(date)).map((date) => ({ date, working: otherwiseWorking(employed, date, today) }));
  if (answers.some(({ working }) => working === true)) return false;
  const open = answers.find(({ working }) => working === undefined);
  return open ? `say first whether ${open.date} would otherwise be a working day` : true;
}

function refusedAsOneHoliday(employed: Employed, days: readonly CalendarDate[], paying: Paying) {
  const paid = (employed.taken ?? []).filter(({ kind }) => kind === 'annual').map(({ date }) => date);
  for (const elsewhere of paid) {
    const [earlier, later] = elsewhere < days[0]! ? [elsewhere, days[0]!] : [days.at(-1)!, elsewhere];
    const joined = oneHoliday(employed, earlier, later, paying);
    if (typeof joined === 'string') return joined;
    if (joined) return `takes annual holidays that are one holiday with those of ${elsewhere}, paid in another run: a run does not work that out yet`;
  }
  return undefined;
}

function refusedBalance(employed: Employed, days: readonly CalendarDate[], weekDays: bigint, { switchesOn, request }: Paying) {
  const agreedDays = employed.terms.filter(({ dated }) => dated <= request.to).flatMap(({ agreedWeek }) => agreedWeek?.daysInHundredths ?? []);
  if (new Set(agreedDays).size > 1) return 'has had the days of the agreed week changed: a run does not work that balance out yet';
  const opening = switchesOn && employed.starts < switchesOn ? employed.openingLeave : undefined;
  if (switchesOn && employed.starts < switchesOn) {
    if (!opening) return 'has no opening leave on record: bring it in before annual holidays are paid';
    if (opening.advanceHundredths) return 'had annual holidays in advance at the switch: a run does not work that one out yet';
    if (!opening.annualSince && completedOn(employed.starts, 12) < switchesOn) {
      return 'had earned no annual holidays at the switch although a year had passed: a run does not work that one out yet';
    }
  }
  const since = opening?.annualSince ?? employed.starts;
  const brought = opening?.annualHundredths ?? 0n;
  const taken = [...(employed.taken ?? []).filter(({ kind }) => kind === 'annual').map(({ date }) => date), ...days].sort();
  for (const [index, date] of taken.entries()) {
    let years = 0;
    while (completedOn(since, 12 * (years + 1)) <= date) years += 1;
    if (brought + BigInt(years) * weeksEarnedAYear * weekDays - BigInt(index + 1) * 100n < 0n) {
      return `has annual holidays on ${date} before they are earned, or more than are left`;
    }
  }
  return undefined;
}

const previousPeriod = ({ request: { frequency, from } }: Paying) => ({
  from: frequency === 'monthly' ? addMonths(from, -1) : addDays(from, { weekly: -7, fortnightly: -14, 'four-weekly': -28 }[frequency]),
  to: addDays(from, -1),
});

const ordinaryWeekOf = ({ rateCents, agreedWeek }: Terms) =>
  agreedWeek && agreedWeek.dayHundredths !== null
    ? nzd(roundedUp(rateCents * agreedWeek.daysInHundredths * agreedWeek.dayHundredths, 10_000n))
    : undefined;

function annualDays(employed: Employed, holidays: Holidays, paying: Paying) {
  const { from, to } = paying.request;
  const days: { date: CalendarDate; minutes: bigint }[] = [];
  for (const { date, kind, hundredths } of employed.leave) {
    if (kind !== 'annual' || hundredths === 0n || date < from || date > to || holidays.dates.has(date)) continue;
    const answer = otherwiseWorking(employed, date, paying.today);
    if (answer === undefined) return `say first whether ${date} would otherwise be a working day`;
    if (!answer) continue;
    if (employed.hours.some((one) => one.date === date && one.ordinaryHundredths > 0n)) {
      return `${date} has hours worked and annual holidays: a run does not work out part days yet`;
    }
    const minutes = hoursOfTheDay(employed, date);
    if (typeof minutes === 'string') return minutes;
    if (hundredths !== undefined && minutesOf(hundredths) < minutes) {
      return `${date} has leave for less than the day's hours: a run does not work out part days yet`;
    }
    days.push({ date, minutes });
  }
  return days.sort((one, other) => one.date.localeCompare(other.date));
}

export function annualLeaveOf(employed: Employed, terms: Terms, holidays: Holidays, paying: Paying): readonly Earning[] | string {
  const days = annualDays(employed, holidays, paying);
  if (typeof days === 'string' || !days.length) return typeof days === 'string' ? days : [];
  const dates = days.map(({ date }) => date);
  const { agreedWeek } = terms;
  if (employed.continues) return 'continues an earlier employment: a run does not work out its annual holidays yet';
  if (!employed.holidayPayAgreedOn || employed.holidayPayAgreedOn > dates[0]!) {
    return `has no agreement on record, made by ${dates[0]}, that annual holidays are paid in the pay of the period: record it first`;
  }
  if (!agreedWeek) return 'has annual holidays and the terms agree no working week: give the days in it';
  if (employed.hasUnpaidLeave) {
    return 'has unpaid leave on record, which can change annual holidays: a run does not work that one out yet';
  }
  const ordinaryWeeklyPay = ordinaryWeekOf(terms);
  const lastPayPeriod = previousPeriod(paying);
  const timing = timingOf(employed, paying.request);
  if (!ordinaryWeeklyPay && daysFromTo(lastPayPeriod.from, lastPayPeriod.to) > leaveRulesFor(timing).ordinaryPayWindowDays) {
    return 'is paid for more than four weeks at a time with no agreed hours: a run does not work out its annual holidays yet';
  }
  const refused =
    refusedAsOneHoliday(employed, dates, paying) ?? refusedBalance(employed, dates, agreedWeek.daysInHundredths, paying);
  if (refused) return refused;
  const payments = holidayPayHistory(employed.past, { starts: employed.starts, switchesOn: paying.switchesOn, from: paying.request.from });
  if (typeof payments === 'string') return payments;
  const { pay } = annualHolidayPay({
    ...timing,
    daysInHundredths: BigInt(days.length) * 100n,
    week: agreedWeek,
    lastPayPeriod,
    payments,
    ...(ordinaryWeeklyPay && { ordinaryWeeklyPay }),
    unpaidLeaveWeeks: { agreedToCount: 0n, notAgreed: 0n },
  });
  const share = pay.minor / BigInt(days.length);
  return days.map(({ date, minutes }, index) => ({
    kind: 'leave',
    leave: 'annual',
    takenOn: date,
    minutes,
    amount: nzd(index < days.length - 1 ? share : pay.minor - share * BigInt(days.length - 1)),
  }));
}
