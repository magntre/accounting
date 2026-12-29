import { addDays, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { nzd, type Money } from '../../../../libs/payroll-nz/src/run/money.ts';
import { averageDailyPay } from '../../../../libs/payroll-nz/src/nz/calc/daily-pay.ts';
import type { Payment } from '../../../../libs/payroll-nz/src/nz/calc/earnings.ts';
import { leaveRulesFor } from '../../../../libs/payroll-nz/src/nz/calc/leave-timing.ts';

type HolidayKind = 'annual' | 'alternative';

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
    readonly paidOn: CalendarDate;
    readonly grossCents: bigint;
    readonly taxedOrdinaryCents?: bigint;
    readonly extraCents: bigint;
    readonly recordIds: readonly string[];
    readonly leaveDays: readonly CalendarDate[];
  }[];
  readonly records: readonly { readonly id: string; readonly date: CalendarDate; readonly overtime?: boolean }[];
  readonly leftOut: readonly { readonly from: CalendarDate; readonly to: CalendarDate; readonly holidays: readonly HolidayKind[] }[];
};

export type PastOf = { readonly starts: CalendarDate; readonly switchesOn: CalendarDate | undefined; readonly from: CalendarDate };

export const takenWhileLeftOut = ({ leftOut }: Past, kind: HolidayKind) => {
  const found = leftOut.find(({ holidays }) => holidays.includes(kind));
  return found && `has ${kind} holidays entered for ${found.from} to ${found.to}, when they were left out of the pay run, so the holidays left cannot be counted. This person cannot be paid here yet`;
};

function gap({ opening, openingDays, runs, records, leftOut }: Past, { starts, switchesOn }: PastOf, since: CalendarDate) {
  const unknown = leftOut.find(({ to }) => to >= since);
  if (unknown) return `they were left out of the pay run for ${unknown.from} to ${unknown.to} and what they were paid for it is not on record. They cannot be paid here yet where that pay counts`;
  if (switchesOn && starts < switchesOn && since < switchesOn) {
    if (!opening.length) return 'there is no pay from before the switch on record: ask whoever set up your payroll to add it';
    const bare = opening.find(
      (one) =>
        one.periodEnd >= since &&
        (one.kind === 'time-worked' || one.kind === 'paid-leave') &&
        one.amountCents > 0n &&
        !openingDays.some((day) => day >= one.periodStart && day <= one.periodEnd),
    );
    if (bare) return `there are no days of work behind the pay of the period to ${bare.periodEnd}: ask whoever set up your payroll to add them`;
  }
  const paid = new Set(runs.flatMap(({ recordIds }) => recordIds));
  const unpaid = records.find(({ id, date }) => date >= since && !paid.has(id));
  return unpaid && `the hours or leave of ${unpaid.date} are in no approved pay run. If they are still to be paid, approve a run that includes them first; if they are wrong, correct them; otherwise this person cannot be paid here yet`;
}

function paymentsOf({ opening, runs }: Past): Payment[] {
  return [
    ...opening.map(({ amountCents, periodEnd, kind, contractual, regular }) => ({
      earnedOn: periodEnd,
      amount: nzd(amountCents),
      kind,
      contractual,
      regular,
    })),
    ...runs.map(({ periodTo, grossCents }) => ({
      earnedOn: periodTo,
      amount: nzd(grossCents),
      kind: 'time-worked' as const,
      contractual: true,
      regular: true,
    })),
  ];
}

function windowOf({ starts, from }: PastOf) {
  const window = addDays(from, -leaveRulesFor({ employedSince: starts, leavePayPeriodStartsOn: from }).dailyPayWindowDays);
  return window > starts ? window : starts;
}

export function holidayPayHistory(past: Past, of: PastOf, reaching?: CalendarDate): readonly Payment[] | string {
  const window = windowOf(of);
  const earliest = reaching && reaching > of.starts ? reaching : of.starts;
  const since = reaching && earliest < window ? earliest : window;
  const starts = [...past.opening.map(({ periodStart }) => periodStart), ...past.runs.map(({ periodFrom }) => periodFrom)];
  const missing = gap(past, of, since) ?? (starts.some((day) => day <= since) ? undefined : `the pay on record does not go back to ${since}: ask whoever set up your payroll to add the earlier pay`);
  if (missing) return `holiday pay cannot be worked out: ${missing}`;
  return paymentsOf(past).filter(({ earnedOn }) => earnedOn >= since);
}

export function averageOf(past: Past, of: PastOf): Money | string {
  const timing = { employedSince: of.starts, leavePayPeriodStartsOn: of.from };
  const since = windowOf(of);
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
  return averageDailyPay({
    ...timing,
    lastPayPeriodEnd: addDays(of.from, -1),
    payments: paymentsOf(past),
    daysWorked: BigInt(days.size),
    because: 'daily-pay-cannot-be-determined',
  }).pay;
}
