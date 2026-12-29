import { addDays, addYears, daysFromTo, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { PaymentKind } from '../../../../libs/payroll-nz/src/nz/calc/earnings.ts';
import { nzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import type { Payment } from '../../../../libs/payroll-nz/src/nz/calc/earnings.ts';
import type { EarlierPay } from '../../../../libs/payroll-nz/src/nz/calc/extra-pay.ts';
import { finalHolidayPay, type FinalPay } from '../../../../libs/payroll-nz/src/nz/calc/final-pay.ts';
import { completedOn, leaveRulesFor } from '../../../../libs/payroll-nz/src/nz/calc/leave-timing.ts';
import type { Earning } from '../../../../libs/payroll-nz/src/nz/calc/pay-run.ts';
import { annualBalance, daysLeftAt, entitlementsBy, ordinaryWeekOf, overtimeLately, previousPeriod } from './annual-leave.ts';
import type { Employed } from './assemble.ts';
import { dayNotWorked, hoursOfTheDay, otherwiseWorking, timingOf, type Paying, termsAt } from './day-pay.ts';
import { holidayDates, unansweredHoliday } from './holidays.ts';
import { holidayPayHistory, recordedElsewhere, takenWhileLeftOut } from './past.ts';

export type InThisPay = {
  readonly lines: readonly Earning[];
  readonly grossCents: bigint;
  readonly alternativeEarned: number;
};

export type Ending = { readonly lines: readonly Earning[]; readonly earlierPays: readonly EarlierPay[] };

const longestLookBackForTheLastDay = 7;

const takenOfKind = (employed: Employed, lines: readonly Earning[], kind: 'annual' | 'alternative') =>
  (employed.taken ?? []).filter((one) => one.kind === kind).length +
  lines.filter((line) => line.kind === 'leave' && line.leave === kind).length;

const taxedKinds: readonly PaymentKind[] = ['time-worked', 'paid-leave', 'acc-weekly-compensation'];

function paysBefore({ past }: Employed, payDate: CalendarDate) {
  const elsewhere = recordedElsewhere(past).map(({ periodEnd, paidOn, lines }) => ({
    periodTo: periodEnd,
    paidOn,
    gross: nzd(
      lines
        .filter(({ kind, regular }) => taxedKinds.includes(kind) || (kind === 'other-pay' && regular))
        .reduce((sum, { amountCents }) => sum + amountCents, 0n),
    ),
  }));
  const runs = past.runs.map(({ periodTo, paidOn, grossCents, extraCents, taxedOrdinaryCents }) => ({
    periodTo,
    paidOn,
    gross: nzd(taxedOrdinaryCents ?? grossCents - extraCents),
  }));
  return [...runs, ...elsewhere].filter((one) => one.paidOn < payDate).sort((one, other) => one.paidOn.localeCompare(other.paidOn));
}

function earlierPaysOf(employed: Employed, { request, switchesOn }: Paying): readonly EarlierPay[] | string {
  const before = paysBefore(employed, request.payDate);
  const needed = switchesOn && employed.starts < switchesOn ? 2 : employed.starts < request.from ? 1 : 0;
  if (before.length < needed) return `has ${before.length} earlier pays in approved runs and the tax on final pay is worked from ${needed}. This person cannot be paid here yet`;
  const oldest = needed ? before.at(-needed) : undefined;
  const between = oldest && employed.past.leftOut.find(({ to, elsewhere }) => !elsewhere && to > oldest.periodTo);
  return between
    ? `was left out of the pay run for ${between.from} to ${between.to}, and the tax on final pay is worked from the ${needed === 1 ? 'last pay' : 'last two pays'}. This person cannot be paid here yet`
    : before.map(({ paidOn, gross }) => ({ paidOn, gross }));
}

function lastWorkingDayPay(employed: Employed, ends: CalendarDate, paying: Paying) {
  for (let back = 0; back < longestLookBackForTheLastDay; back += 1) {
    const date = addDays(ends, -back);
    const answer = otherwiseWorking(employed, date, paying.today);
    if (answer === undefined) return `answer “Would the day have been worked?” for ${date}, under Leave`;
    if (!answer) continue;
    const minutes = hoursOfTheDay(employed, date);
    return typeof minutes === 'string' ? minutes : dayNotWorked(employed, date, minutes, paying);
  }
  return 'has no working day in the last week of employment to take the pay of a day from. This person cannot be paid here yet';
}

function alternativeOf(employed: Employed, ends: CalendarDate, now: InThisPay, paying: Paying) {
  const brought = employed.openingLeave?.alternativeHundredths ?? 0n;
  const gained = (employed.earned?.length ?? 0) + now.alternativeEarned;
  const left = brought + BigInt(gained - takenOfKind(employed, now.lines, 'alternative')) * 100n;
  if (left < 0n) return 'has taken more alternative holidays than were earned. If the leave on record is right, this person cannot be paid here yet; if not, correct it';
  if (left % 100n) return 'has a part day of alternative holiday left. This person cannot be paid here yet';
  if (!left) return { wholeDays: 0n, dayPay: nzd(0n) };
  const dayPay = lastWorkingDayPay(employed, ends, paying);
  return typeof dayPay === 'string' ? dayPay : { wholeDays: left / 100n, dayPay };
}

function holidaysAfter(employed: Employed, ends: CalendarDate, days: bigint, paying: Paying) {
  const found: FinalPay['publicHolidaysInLeave'][number][] = [];
  let left = days;
  for (let date = addDays(ends, 1); left > 0n; date = addDays(date, 1)) {
    if (date > addYears(ends, 1)) return 'has more annual holidays left than fit in a year. If the leave on record is right, this person cannot be paid here yet; if not, correct it';
    const answer = otherwiseWorking(employed, date, paying.today);
    if (answer === undefined) return 'has no working pattern in the terms to place the holidays left after the end. If they work set days, ask whoever set up your payroll to add employment terms with those days; if not, this person cannot be paid here yet';
    if (!answer) continue;
    const holidays = holidayDates(employed, { from: date, to: date }, paying.today);
    if (typeof holidays === 'string') return holidays;
    if (!holidays.includes(date)) {
      left -= 100n;
      continue;
    }
    const minutes = hoursOfTheDay(employed, date);
    if (typeof minutes === 'string') return minutes;
    const dayPay = dayNotWorked(employed, date, minutes, paying);
    if (typeof dayPay === 'string') return dayPay;
    found.push({ on: date, dayPay });
  }
  return found;
}

function annualOf(employed: Employed, ends: CalendarDate, now: InThisPay, paying: Paying) {
  const balance = annualBalance(employed, paying);
  if (typeof balance === 'string') return balance;
  const dayAfter = addDays(ends, 1);
  const years = entitlementsBy(balance, dayAfter);
  const lastEntitledOn = years ? completedOn(balance.since, 12 * years) : balance.entitledAtSwitch;
  const terms = termsAt(employed, ends)!;
  const taken = takenOfKind(employed, now.lines, 'annual');
  if (!lastEntitledOn) {
    if (taken || balance.brought) return 'has annual holidays before any are due. This person cannot be paid here yet';
    return { lastEntitledOn: 'not-yet' as const, untakenHolidays: null, publicHolidaysInLeave: [] };
  }
  if (!terms.agreedWeek) return 'has annual holidays owing and the terms agree no working week. If one was agreed, ask whoever set up your payroll to add employment terms with the days in it; if not, this person cannot be paid here yet';
  const left = daysLeftAt(balance, dayAfter, terms.agreedWeek.daysInHundredths, taken);
  if (left < 0n) return 'has taken more annual holidays than were due. If the leave on record is right, this person cannot be paid here yet; if not, correct it';
  if (!left) return { lastEntitledOn, untakenHolidays: 'all-taken' as const, publicHolidaysInLeave: [] };
  const publicHolidaysInLeave = holidaysAfter(employed, ends, left, paying);
  if (typeof publicHolidaysInLeave === 'string') return publicHolidaysInLeave;
  const ordinaryWeeklyPay = ordinaryWeekOf(terms);
  const lastPayPeriod = previousPeriod(paying.request);
  const window = leaveRulesFor(timingOf(employed, paying.request)).ordinaryPayWindowDays;
  const overtime = overtimeLately(employed, lastPayPeriod, window);
  if ((!ordinaryWeeklyPay || overtime) && daysFromTo(lastPayPeriod.from, lastPayPeriod.to) > window) {
    return 'is paid for more than four weeks at a time with no agreed hours or with recent overtime. This person cannot be paid here yet';
  }
  return {
    lastEntitledOn,
    publicHolidaysInLeave,
    untakenHolidays: {
      daysInHundredths: left,
      week: terms.agreedWeek,
      lastPayPeriod,
      ...(ordinaryWeeklyPay && { ordinaryWeeklyPay }),
      overtimeInTheLastFourWeeks: overtime,
      unpaidLeaveWeeks: { agreedToCount: 0n, notAgreed: 0n },
    },
  };
}

function partSince(cents: bigint, dates: readonly CalendarDate[], from: CalendarDate, to: CalendarDate, since: CalendarDate) {
  if (from >= since || to < since) return cents;
  const days = dates.filter((date) => date >= from && date <= to);
  if (!days.length) for (let date = from; date <= to; date = addDays(date, 1)) days.push(date);
  const worked = [...new Set(days)];
  const after = BigInt(worked.filter((date) => date >= since).length);
  const all = BigInt(worked.length);
  return (cents * after + all - 1n) / all;
}

function earnedFrom(employed: Employed, since: CalendarDate, ends: CalendarDate, now: InThisPay, { request }: Paying) {
  const { opening, openingDays, runs, records } = employed.past;
  const dateOf = new Map(records.map(({ id, date }) => [id, date]));
  const current = [
    ...[...employed.hours, ...employed.leave.filter(({ kind }) => kind !== 'unpaid')].map(({ date }) => date),
    ...now.lines.flatMap((line) => (line.kind === 'leave' && line.takenOn ? [line.takenOn] : [])),
  ];
  return {
    now: { ...now, grossCents: partSince(now.grossCents, current, request.from, ends, since) },
    past: {
      ...employed.past,
      opening: opening.map((one) => ({
        ...one,
        amountCents: partSince(one.amountCents, openingDays, one.periodStart, one.periodEnd, since),
      })),
      leftOut: employed.past.leftOut.map((gap) => {
        const { elsewhere } = gap;
        if (!elsewhere) return gap;
        const days = [...elsewhere.days, ...elsewhere.leave].map(({ date }) => date);
        const lines = elsewhere.lines.map((line) => ({ ...line, amountCents: partSince(line.amountCents, days, gap.from, gap.to, since) }));
        return { ...gap, elsewhere: { ...elsewhere, lines } };
      }),
      runs: runs.map((run) => {
        const dated = [...run.recordIds.flatMap((id) => dateOf.get(id) ?? []), ...run.leaveDays];
        return { ...run, grossCents: partSince(run.grossCents, dated, run.periodFrom, run.periodTo, since) };
      }),
    },
  };
}

function paymentsFor(employed: Employed, since: CalendarDate, ends: CalendarDate, now: InThisPay, paying: Paying) {
  const current: Payment = { earnedOn: ends, amount: nzd(now.grossCents), kind: 'time-worked', contractual: true, regular: true };
  if (employed.starts >= paying.request.from) return [current];
  const history = holidayPayHistory(employed.past, { starts: employed.starts, switchesOn: paying.switchesOn, from: paying.request.from }, since);
  return typeof history === 'string' ? history : [...history, current];
}

export function finalPayOf(employed: Employed, ends: CalendarDate, now: InThisPay, paying: Paying): Ending | string {
  if (employed.continues) return 'was employed in this job before, under an earlier employment. This person cannot be paid here yet';
  if ([...employed.hours, ...employed.leave].some(({ date }) => date > ends)) return `has hours or leave after ${ends}, when the employment ends. If the end date is right, correct those days; if it is wrong, this person cannot be paid here yet`;
  if (employed.hasUnpaidLeave) return 'has unpaid leave on record, which can change annual holidays. This person cannot be paid here yet';
  const uncounted = takenWhileLeftOut(employed.past, 'alternative');
  if (uncounted) return uncounted;
  const earlierPays = earlierPaysOf(employed, paying);
  if (typeof earlierPays === 'string') return earlierPays;
  const annual = annualOf(employed, ends, now, paying);
  if (typeof annual === 'string') return annual;
  const unseen = unansweredHoliday(employed, paying.today);
  if (unseen) return `was left out of the pay run for ${unseen.from} to ${unseen.to}, and which public holidays and regional anniversary day they worked in it is not all on record, so the alternative holidays still owing cannot be counted. This person cannot be paid here yet`;
  const alternativeHolidays = alternativeOf(employed, ends, now, paying);
  if (typeof alternativeHolidays === 'string') return alternativeHolidays;
  const since = annual.lastEntitledOn === 'not-yet' ? employed.starts : annual.lastEntitledOn;
  const payments = paymentsFor(employed, since, ends, now, paying);
  if (typeof payments === 'string') return payments;
  const clipped = annual.lastEntitledOn === 'not-yet' ? undefined : earnedFrom(employed, since, ends, now, paying);
  const earnedSinceEntitled = clipped && paymentsFor({ ...employed, past: clipped.past }, since, ends, clipped.now, paying);
  if (typeof earnedSinceEntitled === 'string') return earnedSinceEntitled;
  const pay = finalHolidayPay({
    ...timingOf(employed, paying.request),
    endsOn: ends,
    ...annual,
    payments,
    ...(earnedSinceEntitled && { earnedSinceEntitled }),
    alternativeHolidays,
    paidInAdvance: nzd(0n),
  });
  const lumps = [
    ['Alternative holidays not taken', pay.alternativeHolidays],
    ['Annual holidays not taken', pay.untakenHolidays?.pay ?? nzd(0n)],
    ['Public holidays in the holidays not taken', pay.publicHolidays],
    ['Annual holiday pay at 8% of earnings', pay.eightPercent.pay],
  ] as const;
  return {
    earlierPays,
    lines: lumps.flatMap(([name, amount]) => (amount.minor > 0n ? [{ kind: 'extra' as const, name, amount }] : [])),
  };
}
