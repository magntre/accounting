import { addDays, addMonths, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { InvalidInput } from '../../../../libs/payroll-nz/src/run/invalid-input.ts';
import { nzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import { calculatePay, type CalculatedPay, type Earning, type LeaveKind, type PartDay, type PayRun } from '../../../../libs/payroll-nz/src/nz/calc/pay-run.ts';
import { parseTaxCode } from '../../../../libs/payroll-nz/src/nz/calc/tax-code.ts';
import type { DeductionNotice, Membership } from '../../../../libs/payroll-nz/src/nz/calc/kiwisaver.ts';
import { Refusal, refusals } from '../../../../libs/payroll-nz/src/nz/refusals.ts';
import type { PayFrequency } from '../../../../libs/payroll-nz/src/nz/rules/paye.ts';
import { annualLeaveOf } from './annual-leave.ts';
import { within } from '../records/cells.ts';
import { finalPayOf } from './final-pay.ts';
import type { HolidayRegion } from '../../../../libs/payroll-nz/src/nz/holiday-regions.ts';
import { holidaysOf } from './holidays.ts';
import { daysWithoutOvertime, hasHoursWorked, overtimeRateAt, rateAt, termsAt } from './day-pay.ts';
import { minutesOf } from './minutes.ts';
import { paidLeaveOf, type PaidByTheDay } from './paid-leave.ts';
import type { Past } from './past.ts';
import { paidElsewhereReason } from './standing.ts';

export type RunRequest = {
  readonly frequency: PayFrequency;
  readonly from: CalendarDate;
  readonly to: CalendarDate;
  readonly payDate: CalendarDate;
};

export type Terms = {
  readonly dated: CalendarDate;
  readonly rateCents: bigint;
  readonly ratePer: string;
  readonly overtimeRateCents?: bigint;
  readonly payCycle: PayFrequency;
  readonly workPattern: string;
  readonly holidayRegion: HolidayRegion;
  readonly agreedWeek?: {
    readonly daysInHundredths: bigint;
    readonly daySeconds: bigint | null;
    readonly agreedBy: string;
    readonly agreedOn: CalendarDate;
  };
};

export type Declared = {
  readonly received: CalendarDate;
  readonly taxCode: string;
  readonly kiwisaver: Membership;
  readonly rate: string | null;
  readonly esctCents: bigint | null;
};

export type Worked = {
  readonly id: string;
  readonly date: CalendarDate;
  readonly ordinarySeconds: bigint;
  readonly overtimeSeconds: bigint;
  readonly approved: boolean;
};

export type Away = {
  readonly seconds?: bigint;
  readonly id: string;
  readonly date: CalendarDate;
  readonly kind: LeaveKind | 'unpaid';
  readonly approved: boolean;
};

export type Confirmed = { readonly working: boolean; readonly seconds?: bigint; readonly average?: boolean; readonly overtimeSeconds?: bigint; readonly partDay?: PartDay };

export type Taken =
  | { readonly kind: PaidByTheDay; readonly date: CalendarDate }
  | {
      readonly kind: 'annual';
      readonly date: CalendarDate;
      readonly cents: bigint;
      readonly periodFrom: CalendarDate;
      readonly periodTo: CalendarDate;
    };

export type Employed = {
  readonly id: string;
  readonly employee: string;
  readonly role: string;
  readonly starts: CalendarDate;
  readonly ends: CalendarDate | null;
  readonly bornOn: CalendarDate;
  readonly terms: readonly Terms[];
  readonly declarations: readonly Declared[];
  readonly hours: readonly Worked[];
  readonly leave: readonly Away[];
  readonly answers: ReadonlyMap<CalendarDate, Confirmed>;
  readonly past: Past;
  readonly paidElsewhere?: boolean;
  readonly paidAcross?: { readonly from: CalendarDate; readonly to: CalendarDate };
  readonly continues?: boolean;
  readonly openingLeave?: {
    readonly sickSince: CalendarDate | null;
    readonly sickHundredths: bigint | null;
    readonly alternativeHundredths: bigint;
    readonly annualSince?: CalendarDate | null;
    readonly annualHundredths?: bigint | null;
    readonly advanceHundredths?: bigint;
  };
  readonly holidayPayAgreedOn?: CalendarDate | null;
  readonly hasUnpaidLeave?: boolean;
  readonly taken?: readonly Taken[];
  readonly earned?: readonly CalendarDate[];
};

export type RunFacts = {
  readonly today: CalendarDate;
  readonly switchesOn: CalendarDate | undefined;
  readonly employments: readonly Employed[];
};

export type Assembled = {
  readonly pays: readonly {
    readonly employmentId: string;
    readonly pay: Paid;
    readonly hoursIds: readonly string[];
    readonly leaveIds: readonly string[];
    readonly alternativeDates: readonly CalendarDate[];
  }[];
  readonly withoutHours: readonly string[];
  readonly leftOut: readonly { readonly employmentId: string; readonly reason: string }[];
};

const inPeriod = <T extends { readonly date: CalendarDate }>(all: readonly T[], { from, to }: RunRequest) =>
  all.filter(({ date }) => date >= from && date <= to);

const periodEnds: Readonly<Record<PayFrequency, (from: CalendarDate) => CalendarDate>> = {
  weekly: (from) => addDays(from, 6),
  fortnightly: (from) => addDays(from, 13),
  'four-weekly': (from) => addDays(from, 27),
  monthly: (from) => addDays(addMonths(from, 1), -1),
};

export const periodEnd = (frequency: PayFrequency, from: CalendarDate) => periodEnds[frequency](from);

function refusedPeriod({ frequency, from, to, payDate }: RunRequest, { today, switchesOn }: RunFacts) {
  if (frequency === 'monthly' && Number(from.slice(8)) > 28) return 'a monthly period starts on one of the first 28 days of a month';
  if (periodEnd(frequency, from) !== to) return `a ${frequency} period that starts on ${from} ends on ${periodEnd(frequency, from)}`;
  if (to > today) return 'the period has not ended, so its hours are not all in';
  if (payDate < from) return 'the pay date is before the period';
  if (switchesOn && from < switchesOn) return `the period starts before the switch on ${switchesOn}`;
  return undefined;
}

const notice = (rate: string): DeductionNotice['deduct'] => {
  if (rate === 'default' || rate === 'reduced' || rate === 'nothing') return rate;
  const basisPoints = within(rate, 100n);
  if (basisPoints === undefined) throw new InvalidInput('invalid-rate', `the KiwiSaver rate ${rate} cannot be read`);
  return { basisPoints };
};

export type Paid = CalculatedPay & { readonly withoutOvertime?: readonly CalendarDate[] };

type PayWorkedOut = { readonly pay: Paid; readonly alternativeDates: readonly CalendarDate[] };

const waiting = 'has hours or leave waiting for approval';

const endedBefore = ({ ends }: Employed, { from }: RunRequest) => ends !== null && ends < from;

function upToLastDay(employed: Employed): Employed {
  const { ends, taken = [], earned = [] } = employed;
  if (ends === null) return employed;
  return { ...employed, taken: taken.filter(({ date }) => date <= ends), earned: earned.filter((date) => date <= ends) };
}

function daysAfterEnd({ ends, hours, leave }: Employed): string | undefined {
  if (ends === null) return undefined;
  const entered = [...hours.filter(hasHoursWorked), ...leave.filter(({ seconds }) => seconds !== 0n)];
  const days = [...new Set(entered.flatMap(({ date }) => (date > ends ? [date] : [])))].sort();
  if (!days.length) return undefined;
  return `has hours or leave on ${days.join(', ')}, after their last day, ${ends}. Either those days are wrong or the last day is: correct one of them. Entering 0 hours takes a day off the record`;
}

function deductedFrom(employed: Employed, { frequency, from, to, payDate }: RunRequest, { today }: RunFacts) {
  const declared = employed.declarations
    .filter(({ received }) => received <= payDate)
    .sort((one, other) => one.received.localeCompare(other.received))
    .at(-1);
  if (!declared) return 'has no tax code declaration received by the pay date: get their IR330 and ask whoever set up your payroll to add it';
  const notices = employed.declarations.flatMap(({ received, rate }) =>
    rate === null ? [] : [{ receivedOn: received, deduct: notice(rate) }],
  );
  return {
    payDate,
    calculatedOn: today,
    period: { from, to },
    frequency,
    taxCode: parseTaxCode(declared.taxCode),
    bornOn: employed.bornOn,
    minimumWage: 'adult',
    payFixedBy: 'hour-or-piece',
    kiwisaver: {
      membership: declared.kiwisaver,
      notices,
      employerUsesReducedRate: false,
      contribution: 'on-top-of-pay',
    },
    esct: { thresholdAmount: nzd(declared.esctCents ?? 0n), pastEmployee: false },
    deductions: [],
  } satisfies Omit<PayRun, 'earnings' | 'endsEmployment' | 'earlierPays'>;
}

function payOf(employed: Employed, request: RunRequest, facts: RunFacts, paidBefore: boolean): PayWorkedOut | string | undefined {
  const { to } = request;
  const { today, switchesOn } = facts;
  const hours = inPeriod(employed.hours, request);
  const leave = inPeriod(employed.leave, request);
  if ([...hours, ...leave].some(({ approved }) => !approved)) return waiting;
  if ([...employed.hours, ...employed.leave].some(({ date }) => !termsAt(employed, date))) {
    return 'has hours or leave dated before any terms of employment. If those days are right, ask whoever set up your payroll to add terms from an earlier date; if not, correct them';
  }
  const unrated = hours.find(({ date, overtimeSeconds }) => overtimeSeconds > 0n && !termsAt(employed, date)!.overtimeRateCents);
  if (unrated) return `has overtime on ${unrated.date} and the terms of that day give no overtime rate. If a rate was agreed, ask whoever set up your payroll to add employment terms with it, from a later date than those on record and no later than that day; if the time was not overtime, correct the hours`;
  const late = daysAfterEnd(employed);
  if (late) return late;
  const run = deductedFrom(employed, request, facts);
  if (endedBefore(employed, request)) {
    if (typeof run === 'string') return run;
    return { pay: calculatePay({ ...run, earnings: [], endsEmployment: false, earlierPays: [] }), alternativeDates: [] };
  }
  const paying = { request, today, switchesOn };
  const ends = employed.ends && employed.ends <= to ? employed.ends : undefined;
  const holidays = holidaysOf(employed, paying);
  if (typeof holidays === 'string') return holidays;
  const stray = leave.find(({ kind, date, seconds }) => kind === 'public-holiday' && seconds !== 0n && !holidays.dates.has(date));
  if (stray) return `has a public holiday entered on ${stray.date}, which is not one. If the holiday was moved to that day by agreement, this person cannot be paid here yet; if not, correct the leave`;
  const annualLeave = annualLeaveOf(employed, holidays, paying);
  if (typeof annualLeave === 'string') return annualLeave;
  const paidLeave = paidLeaveOf(employed, holidays, paying);
  if (typeof paidLeave === 'string') return paidLeave;
  const worked = hours.filter((one) => hasHoursWorked(one) && !holidays.dates.has(one.date));
  if (!paidBefore && !ends && !worked.length && !holidays.lines.length && !paidLeave.length && !annualLeave.length) return undefined;
  if (typeof run === 'string') return run;
  const earnings: readonly Earning[] = [
    ...worked.flatMap(({ date, ordinarySeconds, overtimeSeconds }) => [
      ...(ordinarySeconds
        ? [{ kind: 'time' as const, name: employed.role, workedOn: date, minutes: minutesOf(ordinarySeconds), rate: rateAt(employed, date) }]
        : []),
      ...(overtimeSeconds
        ? [{ kind: 'time' as const, name: `${employed.role}, overtime`, workedOn: date, minutes: minutesOf(overtimeSeconds), rate: overtimeRateAt(employed, date) }]
        : []),
    ]),
    ...holidays.lines,
    ...paidLeave,
    ...annualLeave,
  ];
  const withoutOvertime = daysWithoutOvertime(employed, [...holidays.lines, ...paidLeave]);
  const noted = (pay: CalculatedPay): Paid => (withoutOvertime.length ? { ...pay, withoutOvertime } : pay);
  const ordinary = calculatePay({ ...run, earnings, endsEmployment: false, earlierPays: [] });
  if (!ends) return { pay: noted(ordinary), alternativeDates: holidays.alternative };
  const inThisPay = { lines: earnings, grossCents: ordinary.gross.minor, alternativeEarned: holidays.alternative.length };
  const ending = finalPayOf(employed, ends, inThisPay, paying);
  if (typeof ending === 'string') return ending;
  const pay = calculatePay({ ...run, earnings: [...earnings, ...ending.lines], endsEmployment: true, earlierPays: ending.earlierPays });
  return { pay: noted(pay), alternativeDates: holidays.alternative };
}

const paidOn = ({ starts, ends }: Employed, { from, to }: RunRequest) => starts <= to && (!ends || ends >= from);

type CannotPay = { readonly employmentId: string; readonly message: string; readonly paid?: true };

export function assembleRun(
  request: RunRequest,
  facts: RunFacts,
  paidBefore: readonly string[] = [],
  leaveOut: readonly string[] = [],
  elsewhere: readonly string[] = [],
  saidElsewhereBefore: readonly string[] = [],
): Assembled | { readonly refused: readonly string[]; readonly cannot: readonly CannotPay[] } {
  const period = refusedPeriod(request, facts);
  if (period) return { refused: [period], cannot: [] };
  const refused: string[] = [];
  const cannot: CannotPay[] = [];
  const leftOut: Assembled['leftOut'][number][] = [];
  const pays: Assembled['pays'][number][] = [];
  const withoutHours: string[] = [];
  const noHours: string[] = [];
  const owedNothing = (one: Employed) => paidBefore.includes(one.id) && endedBefore(one, request);
  for (const employed of facts.employments.filter((one) => paidOn(one, request) || owedNothing(one)).map(upToLastDay)) {
    if (employed.paidElsewhere || elsewhere.includes(employed.id)) {
      leftOut.push({ employmentId: employed.id, reason: paidElsewhereReason });
      continue;
    }
    const known = employed.terms.filter(({ dated }) => dated <= request.to).sort((one, other) => one.dated.localeCompare(other.dated));
    const opening = employed.starts > request.from ? employed.starts : request.from;
    const changes = known.filter(({ dated }) => dated > opening);
    const during = [...known.filter(({ dated }) => dated <= opening).slice(-1), ...changes];
    const name = `${employed.employee} as ${employed.role}`;
    const stop = (reason: string) => {
      if (saidElsewhereBefore.includes(employed.id)) {
        leftOut.push({ employmentId: employed.id, reason: paidElsewhereReason });
        return;
      }
      const paid = paidBefore.includes(employed.id);
      if (leaveOut.includes(employed.id) && !paid) {
        leftOut.push({ employmentId: employed.id, reason });
        return;
      }
      refused.push(`${name}: ${reason}`);
      cannot.push({ employmentId: employed.id, message: `${name}: ${reason}`, ...(paid && { paid }) });
    };
    if (employed.paidAcross) {
      const { from, to } = employed.paidAcross;
      stop(`has pay recorded as paid another way for ${from} to ${to}, which overlaps this period without being it. This person cannot be paid here for this period`);
      continue;
    }
    if (!endedBefore(employed, request)) {
      if (!known.length) {
        stop('has no terms of employment on record: ask whoever set up your payroll to add them');
        continue;
      }
      if (during.every(({ payCycle }) => payCycle !== request.frequency)) continue;
      if (changes.length === known.length) {
        stop('has no terms of employment on record for the start of the period: ask whoever set up your payroll to add them');
        continue;
      }
      if (during.some(({ payCycle }) => payCycle !== request.frequency)) {
        stop('changes pay cycle within the period. This person cannot be paid here yet');
        continue;
      }
      if (during.some(({ ratePer }) => ratePer !== 'hour')) {
        stop('is not paid by the hour. This person cannot be paid here yet');
        continue;
      }
    }
    try {
      const worked = payOf(employed, request, facts, paidBefore.includes(employed.id));
      if (worked === waiting) refused.push(`${name}: ${waiting}`);
      else if (typeof worked === 'string') stop(worked);
      else if (!worked) {
        withoutHours.push(employed.id);
        noHours.push(`${name}: has no hours in the period`);
      } else {
        const ids = (all: readonly { readonly id: string; readonly date: CalendarDate }[]) => inPeriod(all, request).map(({ id }) => id);
        pays.push({ employmentId: employed.id, ...worked, hoursIds: ids(employed.hours), leaveIds: ids(employed.leave) });
      }
    } catch (error) {
      if (!(error instanceof Refusal) && !(error instanceof InvalidInput)) throw error;
      const elsewhere = error instanceof Refusal && 'onlyByHand' in refusals[error.code];
      stop(elsewhere ? `${refusals[error.code].what}. This person cannot be paid here yet` : error.message);
    }
  }
  if (!refused.length && !pays.length) refused.push('there is nothing to pay in this period', ...noHours);
  return refused.length ? { refused, cannot } : { pays, withoutHours, leftOut };
}
