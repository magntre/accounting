import type { CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { CalculatedPay, Earning } from '../../../../libs/payroll-nz/src/nz/calc/pay-run.ts';
import { bereavementDays, paidLeaveBalance } from '../../../../libs/payroll-nz/src/nz/calc/paid-leave.ts';
import { completedOn } from '../../../../libs/payroll-nz/src/nz/calc/leave-timing.ts';
import { nzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import { Refusal } from '../../../../libs/payroll-nz/src/nz/refusals.ts';
import type { Away, Employed, Taken } from './assemble.ts';
import { dayNotWorked, hasHoursWorked, hoursOfTheDay, longerThanADay, otherwiseWorking, overtimeRateAt, rateAt, timingOf, type Paying } from './day-pay.ts';
import { unansweredHoliday, type Holidays } from './holidays.ts';
import { minutesOf } from './minutes.ts';
import { takenWhileLeftOut } from './past.ts';

const paidByTheDay = ['sick', 'bereavement', 'family-violence', 'alternative'] as const;

export type PaidByTheDay = (typeof paidByTheDay)[number];

export const isPaidByTheDay = (kind: Away['kind']): kind is PaidByTheDay => (paidByTheDay as readonly string[]).includes(kind);

type Due = { readonly date: CalendarDate; readonly kind: PaidByTheDay };

const beyond = (date: CalendarDate) => `has paid leave on ${date} before it is earned, or more than is left. If the leave is right, this person cannot be paid here yet; if not, correct it`;

function sickAtTheSwitch(employed: Employed, switchesOn: CalendarDate | undefined) {
  if (!switchesOn || employed.starts >= switchesOn) return undefined;
  if (!employed.openingLeave) return 'has no leave balances from before the switch on record: ask whoever set up your payroll to add them';
  const { sickSince, sickHundredths } = employed.openingLeave;
  if (sickSince === null || sickHundredths === null) {
    if (completedOn(employed.starts, 6) >= switchesOn) return undefined;
    return 'had earned no sick leave at the switch although six months had passed. This person cannot be paid here yet';
  }
  if (sickHundredths % 100n) return 'has a part day of sick leave left at the switch. This person cannot be paid here yet';
  return { from: sickSince, days: sickHundredths / 100n };
}

function refusedAlternative(employed: Employed, dates: readonly CalendarDate[], earned: readonly CalendarDate[], paying: Paying) {
  const { switchesOn } = paying;
  if (!dates.length) return undefined;
  const uncounted = takenWhileLeftOut(employed.past, 'alternative');
  if (uncounted) return uncounted;
  if (switchesOn && employed.starts < switchesOn && !employed.openingLeave) {
    return 'has no leave balances from before the switch on record: ask whoever set up your payroll to add them';
  }
  const brought = employed.openingLeave?.alternativeHundredths ?? 0n;
  const gained = [...(employed.earned ?? []), ...earned];
  const taken = [...(employed.taken ?? []).filter((one) => one.kind === 'alternative').map((one) => one.date), ...dates].sort();
  for (const [index, date] of taken.entries()) {
    const before = gained.filter((one) => one < date).length;
    if (brought + BigInt(before - index - 1) * 100n >= 0n) continue;
    const unseen = unansweredHoliday(employed, paying.today);
    if (unseen) return `may have earned an alternative holiday from ${unseen.from} to ${unseen.to}, when they were left out of the pay run, and whether one is owed is not on record. This person cannot be paid here yet`;
    return beyond(dates.includes(date) ? date : dates[0]!);
  }
  return undefined;
}

function refusedBalance(employed: Employed, due: readonly Due[], paying: Paying): string | undefined {
  for (const { kind, date } of due) {
    if (kind === 'alternative') continue;
    const timing = timingOf(employed, paying.request);
    try {
      if (kind === 'bereavement') {
        bereavementDays({ ...timing, on: date, listedInTheAct: 0n, acceptedByTheEmployer: 0n });
        continue;
      }
      const lastEntitlement = kind === 'sick' ? sickAtTheSwitch(employed, paying.switchesOn) : undefined;
      if (typeof lastEntitlement === 'string') return lastEntitlement;
      const daysTakenOn = [...(employed.taken ?? []), ...due].filter((one) => one.kind === kind).map((one) => one.date);
      paidLeaveBalance({
        ...timing,
        kind: kind === 'sick' ? 'sick' : 'familyViolence',
        on: daysTakenOn.toSorted().at(-1)!,
        daysTakenOn,
        ...(lastEntitlement && { lastEntitlement }),
      });
    } catch (error) {
      if (error instanceof Refusal && error.code === 'leave-in-advance') return beyond(date);
      throw error;
    }
  }
  return undefined;
}

export const hasSickDay = (employed: Employed, date: CalendarDate, paying: Paying) =>
  refusedBalance(employed, [{ date, kind: 'sick' }], paying) === undefined;

export function takenBy(line: CalculatedPay['lines'][number], periodFrom: CalendarDate, periodTo: CalendarDate): Taken[] {
  if (line.kind !== 'leave' || !line.takenOn || line.partDay === 'paid' || line.partDay === 'unpaid') return [];
  const { leave: kind, takenOn: date, amount } = line;
  if (kind === 'annual') return [{ kind, date, cents: amount.minor, periodFrom, periodTo }];
  return isPaidByTheDay(kind) ? [{ kind, date }] : [];
}

function workedPay(employed: Employed, date: CalendarDate) {
  const parts = employed.hours.filter((one) => one.date === date).flatMap(({ ordinarySeconds, overtimeSeconds }) => [
    { minutes: minutesOf(ordinarySeconds), rate: ordinarySeconds ? rateAt(employed, date) : nzd(0n) },
    { minutes: minutesOf(overtimeSeconds), rate: overtimeSeconds ? overtimeRateAt(employed, date) : nzd(0n) },
  ]);
  return {
    minutes: parts.reduce((sum, { minutes }) => sum + minutes, 0n),
    cents: parts.reduce((sum, { minutes, rate }) => sum + (minutes * rate.minor) / 60n, 0n),
  };
}

function restOfTheDay(employed: Employed, date: CalendarDate, paying: Paying): Extract<Earning, { readonly kind: 'leave' }> | string {
  const partDay = employed.answers.get(date)?.partDay;
  if (!partDay) return `${date} has hours worked and sick leave: say under “Would the day have been worked?” how the rest of the day is paid`;
  const minutes = hoursOfTheDay(employed, date);
  if (typeof minutes === 'string') return minutes;
  const wholeDay = minutes + minutesOf(employed.answers.get(date)?.overtimeSeconds ?? 0n);
  const tooLong = longerThanADay(date, wholeDay);
  if (tooLong) return tooLong;
  const worked = workedPay(employed, date);
  if (worked.minutes >= wholeDay) return `has sick leave and the hours of a whole day worked on ${date}. If both are right, this person cannot be paid here yet; if not, correct them`;
  const line = { kind: 'leave', leave: 'sick', takenOn: date, partDay, minutes: wholeDay - worked.minutes } as const;
  if (partDay === 'unpaid') return { ...line, amount: nzd(0n) };
  const day = dayNotWorked(employed, date, minutes, paying);
  if (typeof day === 'string') return day;
  return { ...line, amount: nzd(day.minor > worked.cents ? day.minor - worked.cents : 0n) };
}

export function paidLeaveOf(employed: Employed, holidays: Holidays, paying: Paying): readonly Earning[] | string {
  const { from, to } = paying.request;
  const lines: Earning[] = [];
  const due: Due[] = [];
  for (const { date, kind, seconds } of employed.leave) {
    if (!isPaidByTheDay(kind) || seconds === 0n || date < from || date > to || holidays.dates.has(date)) continue;
    const answer = otherwiseWorking(employed, date, paying.today);
    if (answer === undefined) return `answer “Would the day have been worked?” for ${date}, under Leave`;
    if (!answer) continue;
    if (employed.continues) return 'was employed in this job before, under an earlier employment. This person cannot be paid here yet';
    if (employed.hours.some((one) => one.date === date && hasHoursWorked(one))) {
      if (kind === 'sick') {
        const rest = restOfTheDay(employed, date, paying);
        if (typeof rest === 'string') return rest;
        lines.push(rest);
        if (rest.partDay === 'sick-day') due.push({ date, kind });
        continue;
      }
      return `has hours worked and paid leave on ${date}. If both are right, this person cannot be paid here yet; if not, correct them`;
    }
    const minutes = hoursOfTheDay(employed, date);
    if (typeof minutes === 'string') return minutes;
    if (seconds !== undefined && minutesOf(seconds) < minutes) {
      return `has leave for less than the day's hours on ${date}. If that is right, this person cannot be paid here yet; if not, correct the leave`;
    }
    const amount = dayNotWorked(employed, date, minutes, paying);
    if (typeof amount === 'string') return amount;
    lines.push({ kind: 'leave', leave: kind, takenOn: date, minutes, amount });
    due.push({ date, kind });
  }
  const alternative = due.filter((one) => one.kind === 'alternative').map((one) => one.date).sort();
  return refusedAlternative(employed, alternative, holidays.alternative, paying) ?? refusedBalance(employed, due, paying) ?? lines;
}
