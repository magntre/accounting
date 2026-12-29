import { addDays, addMonths, daysFromTo, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { nzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import { annualHolidayPay } from '../../../../libs/payroll-nz/src/nz/calc/annual-holiday.ts';
import { roundedUp } from '../../../../libs/payroll-nz/src/nz/calc/earnings.ts';
import { completedOn, leaveRulesFor } from '../../../../libs/payroll-nz/src/nz/calc/leave-timing.ts';
import type { Earning } from '../../../../libs/payroll-nz/src/nz/calc/pay-run.ts';
import type { Employed, Taken, Terms } from './assemble.ts';
import { hasHoursWorked, hoursOfTheDay, otherwiseWorking, timingOf, type Paying, termsAt } from './day-pay.ts';
import { holidayDates, type Holidays } from './holidays.ts';
import { minutesOf } from './minutes.ts';
import { holidayPayHistory, takenWhileLeftOut } from './past.ts';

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
  return open ? `answer “Would the day have been worked?” for ${open.date}, under Leave` : true;
}

type PaidBefore = Extract<Taken, { kind: 'annual' }>;

const annualPaidElsewhere = (employed: Employed) =>
  (employed.taken ?? []).filter((one) => one.kind === 'annual').sort((one, other) => one.date.localeCompare(other.date));

function paidBefore(employed: Employed, days: readonly CalendarDate[], paying: Paying): readonly PaidBefore[] | string {
  const chain: PaidBefore[] = [];
  let next = days[0]!;
  for (const one of annualPaidElsewhere(employed).reverse()) {
    const later = one.date > days[0]!;
    const joined = later ? oneHoliday(employed, days.at(-1)!, one.date, paying) : oneHoliday(employed, one.date, next, paying);
    if (typeof joined === 'string') return joined;
    if (joined && later) return `takes annual holidays that are one holiday with those of ${one.date}, which a later run paid. This person cannot be paid here yet`;
    if (later) continue;
    if (!joined) break;
    chain.push(one);
    next = one.date;
  }
  return chain.reverse();
}

function daysThatContinue(employed: Employed, days: readonly CalendarDate[], paying: Paying): number | string {
  for (let count = 1; count < days.length; count += 1) {
    const joined = oneHoliday(employed, days[count - 1]!, days[count]!, paying);
    if (typeof joined === 'string') return joined;
    if (!joined) return count;
  }
  return days.length;
}

export function annualBalance(employed: Employed, { switchesOn, request }: Paying) {
  const agreedDays = employed.terms.filter(({ dated }) => dated <= request.to).flatMap(({ agreedWeek }) => agreedWeek?.daysInHundredths ?? []);
  if (new Set(agreedDays).size > 1) return 'has had the days of the agreed week changed. This person cannot be paid here yet';
  const uncounted = takenWhileLeftOut(employed.past, 'annual');
  if (uncounted) return uncounted;
  const opening = switchesOn && employed.starts < switchesOn ? employed.openingLeave : undefined;
  if (switchesOn && employed.starts < switchesOn) {
    if (!opening) return 'has no leave balances from before the switch on record: ask whoever set up your payroll to add them';
    if (opening.advanceHundredths) return 'had annual holidays in advance at the switch. This person cannot be paid here yet';
    if (!opening.annualSince && completedOn(employed.starts, 12) < switchesOn) {
      return 'had earned no annual holidays at the switch although a year had passed. This person cannot be paid here yet';
    }
  }
  return { since: opening?.annualSince ?? employed.starts, brought: opening?.annualHundredths ?? 0n, entitledAtSwitch: opening?.annualSince ?? null };
}

type Balance = Exclude<ReturnType<typeof annualBalance>, string>;

export function entitlementsBy({ since }: Balance, date: CalendarDate) {
  let years = 0;
  while (completedOn(since, 12 * (years + 1)) <= date) years += 1;
  return years;
}

export const daysLeftAt = (balance: Balance, date: CalendarDate, weekDays: bigint, taken: number) =>
  balance.brought + BigInt(entitlementsBy(balance, date)) * weeksEarnedAYear * weekDays - BigInt(taken) * 100n;

function refusedBalance(employed: Employed, days: readonly CalendarDate[], weekDays: bigint, paying: Paying) {
  const balance = annualBalance(employed, paying);
  if (typeof balance === 'string') return balance;
  const taken = [...(employed.taken ?? []).filter(({ kind }) => kind === 'annual').map(({ date }) => date), ...days].sort();
  for (const [index, date] of taken.entries()) {
    if (daysLeftAt(balance, date, weekDays, index + 1) < 0n) return `has annual holidays on ${date} before they are earned, or more than are left. If the leave is right, this person cannot be paid here yet; if not, correct it`;
  }
  return undefined;
}

type Period = Pick<Paying['request'], 'frequency' | 'from'>;

export const previousPeriod = ({ frequency, from }: Period) => ({
  from: frequency === 'monthly' ? addMonths(from, -1) : addDays(from, { weekly: -7, fortnightly: -14, 'four-weekly': -28 }[frequency]),
  to: addDays(from, -1),
});

export const ordinaryWeekOf = ({ rateCents, agreedWeek }: Terms) =>
  agreedWeek && agreedWeek.dayHundredths !== null
    ? nzd(roundedUp(rateCents * agreedWeek.daysInHundredths * agreedWeek.dayHundredths, 10_000n))
    : undefined;

export function overtimeLately({ past, answers }: Employed, { from, to }: { readonly from: CalendarDate; readonly to: CalendarDate }, days: number) {
  const window = addDays(to, 1 - days);
  const first = from < window ? from : window;
  const within = (date: CalendarDate) => date >= first && date <= to;
  const paidNotWorked = past.runs.flatMap(({ leaveDays }) => leaveDays);
  return past.records.some(({ date, overtime }) => overtime && within(date))
    || paidNotWorked.some((date) => !!answers.get(date)?.overtimeSeconds && within(date));
}

type Day = { readonly date: CalendarDate; readonly minutes: bigint };

function annualDays(employed: Employed, holidays: Holidays, paying: Paying) {
  const { from, to } = paying.request;
  const days: Day[] = [];
  for (const { date, kind, seconds } of employed.leave) {
    if (kind !== 'annual' || seconds === 0n || date < from || date > to || holidays.dates.has(date)) continue;
    const answer = otherwiseWorking(employed, date, paying.today);
    if (answer === undefined) return `answer “Would the day have been worked?” for ${date}, under Leave`;
    if (!answer) continue;
    if (employed.hours.some((one) => one.date === date && hasHoursWorked(one))) {
      return `has hours worked and annual holidays on ${date}. If both are right, this person cannot be paid here yet; if not, correct them`;
    }
    const minutes = hoursOfTheDay(employed, date);
    if (typeof minutes === 'string') return minutes;
    if (seconds !== undefined && minutesOf(seconds) < minutes) {
      return `has leave for less than the day's hours on ${date}. If that is right, this person cannot be paid here yet; if not, correct the leave`;
    }
    days.push({ date, minutes });
  }
  return days.sort((one, other) => one.date.localeCompare(other.date));
}

function holidayPay(employed: Employed, terms: Terms, count: number, start: Period, paying: Paying): bigint | string {
  const ordinaryWeeklyPay = ordinaryWeekOf(terms);
  const lastPayPeriod = previousPeriod(start);
  const timing = timingOf(employed, { ...paying.request, ...start });
  const window = leaveRulesFor(timing).ordinaryPayWindowDays;
  const long = daysFromTo(lastPayPeriod.from, lastPayPeriod.to) > window;
  const overtime = overtimeLately(employed, lastPayPeriod, window);
  if (long && (!ordinaryWeeklyPay || overtime)) {
    return 'is paid for more than four weeks at a time with no agreed hours or with recent overtime. This person cannot be paid here yet';
  }
  const payments = holidayPayHistory(employed.past, { starts: employed.starts, switchesOn: paying.switchesOn, from: start.from });
  if (typeof payments === 'string') return payments;
  const { pay } = annualHolidayPay({
    ...timing,
    daysInHundredths: BigInt(count) * 100n,
    week: terms.agreedWeek!,
    lastPayPeriod,
    payments,
    ...(ordinaryWeeklyPay && { ordinaryWeeklyPay }),
    overtimeInTheLastFourWeeks: overtime,
    unpaidLeaveWeeks: { agreedToCount: 0n, notAgreed: 0n },
  });
  return pay.minor;
}

function linesOf(days: readonly Day[], cents: bigint, asAt?: CalendarDate): Earning[] {
  const share = cents / BigInt(days.length || 1);
  return days.map(({ date, minutes }, index) => ({
    kind: 'leave',
    leave: 'annual',
    takenOn: date,
    minutes,
    amount: nzd(index < days.length - 1 ? share : cents - share * BigInt(days.length - 1)),
    ...(asAt && { asAt }),
  }));
}

function restOfHoliday(employed: Employed, chain: readonly PaidBefore[], count: number, paying: Paying): bigint | string {
  const [{ periodFrom }] = chain as [PaidBefore];
  const terms = termsAt(employed, chain[0]!.date)!;
  const whole = holidayPay(employed, terms, chain.length + count, { frequency: terms.payCycle, from: periodFrom }, paying);
  if (typeof whole === 'string') return whole;
  const rest = chain.reduce((left, { cents }) => left - cents, whole);
  return rest < 0n ? 'has been paid more for the start of this holiday than the whole of it now comes to. This person cannot be paid here yet' : rest;
}

function holidaysByTerms(employed: Employed, days: readonly Day[], paying: Paying) {
  const groups: { terms: Terms; days: Day[] }[] = [];
  let previous: CalendarDate | undefined;
  for (const day of days) {
    const joined = previous ? oneHoliday(employed, previous, day.date, paying) : false;
    if (typeof joined === 'string') return joined;
    const group = groups.at(-1);
    const terms = joined ? group!.terms : termsAt(employed, day.date)!;
    if (group?.terms === terms) group.days.push(day);
    else groups.push({ terms, days: [day] });
    previous = day.date;
  }
  return groups;
}

export function annualLeaveOf(employed: Employed, holidays: Holidays, paying: Paying): readonly Earning[] | string {
  const days = annualDays(employed, holidays, paying);
  if (typeof days === 'string' || !days.length) return typeof days === 'string' ? days : [];
  const dates = days.map(({ date }) => date);
  if (employed.continues) return 'was employed in this job before, under an earlier employment. This person cannot be paid here yet';
  const chain = paidBefore(employed, dates, paying);
  if (typeof chain === 'string') return chain;
  const firstDay = chain[0]?.date ?? dates[0]!;
  const agreedWeek = termsAt(employed, firstDay)?.agreedWeek;
  if (!employed.holidayPayAgreedOn || employed.holidayPayAgreedOn > firstDay) {
    return `has no agreement on record, made by ${firstDay}, that annual holidays are paid in the pay of the period. If that was agreed by then, ask whoever set up your payroll to record it; if not, this person cannot be paid here yet`;
  }
  if (!agreedWeek) return 'has annual holidays and the terms agree no working week. If one was agreed, ask whoever set up your payroll to add employment terms with the days in it; if not, this person cannot be paid here yet';
  if (employed.hasUnpaidLeave) {
    return 'has unpaid leave on record, which can change annual holidays. This person cannot be paid here yet';
  }
  const refused = refusedBalance(employed, dates, agreedWeek.daysInHundredths, paying);
  if (refused) return refused;
  const continuing = chain.length ? daysThatContinue(employed, dates, paying) : 0;
  if (typeof continuing === 'string') return continuing;
  const lines: Earning[] = [];
  if (continuing) {
    const rest = restOfHoliday(employed, chain, continuing, paying);
    if (typeof rest === 'string') return rest;
    lines.push(...linesOf(days.slice(0, continuing), rest, firstDay));
  }
  const fresh = holidaysByTerms(employed, days.slice(continuing), paying);
  if (typeof fresh === 'string') return fresh;
  for (const { terms, days: together } of fresh) {
    if (!terms.agreedWeek) return 'has annual holidays and the terms agree no working week. If one was agreed, ask whoever set up your payroll to add employment terms with the days in it; if not, this person cannot be paid here yet';
    const pay = holidayPay(employed, terms, together.length, paying.request, paying);
    if (typeof pay === 'string') return pay;
    lines.push(...linesOf(together, pay));
  }
  return lines;
}
