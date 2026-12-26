import { addDays, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { nzd, type Money } from '../../../../libs/payroll-nz/src/run/money.ts';
import { averageDailyPay } from '../../../../libs/payroll-nz/src/nz/calc/daily-pay.ts';
import type { Payment } from '../../../../libs/payroll-nz/src/nz/calc/earnings.ts';
import { leaveRulesFor } from '../../../../libs/payroll-nz/src/nz/calc/leave-timing.ts';

export type Past = {
  readonly opening: readonly (Omit<Payment, 'amount'> & {
    readonly periodStart: CalendarDate;
    readonly periodEnd: CalendarDate;
    readonly amountCents: bigint;
  })[];
  readonly openingDays: readonly CalendarDate[];
  readonly runs: readonly {
    readonly periodFrom: CalendarDate;
    readonly periodTo: CalendarDate;
    readonly grossCents: bigint;
    readonly recordIds: readonly string[];
    readonly leaveDays: readonly CalendarDate[];
  }[];
  readonly records: readonly { readonly id: string; readonly date: CalendarDate }[];
};

export type PastOf = { readonly starts: CalendarDate; readonly switchesOn: CalendarDate | undefined; readonly from: CalendarDate };

function gap({ opening, openingDays, runs, records }: Past, { starts, switchesOn }: PastOf, since: CalendarDate) {
  if (switchesOn && starts < switchesOn && since < switchesOn) {
    if (!opening.length) return 'there is no pay from before the switch on record';
    const bare = opening.find(
      (one) =>
        one.periodEnd >= since &&
        (one.kind === 'time-worked' || one.kind === 'paid-leave') &&
        one.amountCents > 0n &&
        !openingDays.some((day) => day >= one.periodStart && day <= one.periodEnd),
    );
    if (bare) return `there are no days of work behind the pay of the period to ${bare.periodEnd}`;
  }
  const paid = new Set(runs.flatMap(({ recordIds }) => recordIds));
  const unpaid = records.find(({ id, date }) => date >= since && !paid.has(id));
  return unpaid && `the hours or leave of ${unpaid.date} are in no approved pay run`;
}

export function averageOf(past: Past, of: PastOf): Money | string {
  const timing = { employedSince: of.starts, leavePayPeriodStartsOn: of.from };
  const window = addDays(of.from, -leaveRulesFor(timing).dailyPayWindowDays);
  const since = window > of.starts ? window : of.starts;
  const missing = gap(past, of, since);
  if (missing) return `average daily pay cannot be worked out: ${missing}`;
  const paid = new Set(past.runs.flatMap(({ recordIds }) => recordIds));
  const [first = since] = [
    since,
    ...past.opening.filter(({ periodEnd }) => periodEnd >= since).map(({ periodStart }) => periodStart),
    ...past.runs.filter(({ periodTo }) => periodTo >= since).map(({ periodFrom }) => periodFrom),
  ].sort();
  const days = new Set(
    [
      ...past.openingDays,
      ...past.records.filter(({ id }) => paid.has(id)).map(({ date }) => date),
      ...past.runs.flatMap(({ leaveDays }) => leaveDays),
    ].filter((date) => date >= first && date < of.from),
  );
  const payments: Payment[] = [
    ...past.opening.map(({ amountCents, periodEnd, kind, contractual, regular }) => ({
      earnedOn: periodEnd,
      amount: nzd(amountCents),
      kind,
      contractual,
      regular,
    })),
    ...past.runs.map(({ periodTo, grossCents }) => ({
      earnedOn: periodTo,
      amount: nzd(grossCents),
      kind: 'time-worked' as const,
      contractual: true,
      regular: true,
    })),
  ];
  return averageDailyPay({
    ...timing,
    lastPayPeriodEnd: addDays(of.from, -1),
    payments,
    daysWorked: BigInt(days.size),
    because: 'daily-pay-cannot-be-determined',
  }).pay;
}
