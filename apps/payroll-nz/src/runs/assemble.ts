import { addDays, addMonths, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { InvalidInput } from '../../../../libs/payroll-nz/src/run/invalid-input.ts';
import { nzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import { calculatePay, type CalculatedPay, type LeaveKind } from '../../../../libs/payroll-nz/src/nz/calc/pay-run.ts';
import { publicHolidaysFor, weekendHolidayDates } from '../../../../libs/payroll-nz/src/nz/calc/public-holidays.ts';
import { parseTaxCode } from '../../../../libs/payroll-nz/src/nz/calc/tax-code.ts';
import type { DeductionNotice, Membership } from '../../../../libs/payroll-nz/src/nz/calc/kiwisaver.ts';
import { Refusal } from '../../../../libs/payroll-nz/src/nz/refusals.ts';
import type { PayFrequency } from '../../../../libs/payroll-nz/src/nz/rules/paye.ts';
import { within } from '../records/cells.ts';

export type RunRequest = {
  readonly frequency: PayFrequency;
  readonly from: CalendarDate;
  readonly to: CalendarDate;
  readonly payDate: CalendarDate;
  readonly anniversaryDayInPeriod: boolean;
};

export type Terms = {
  readonly dated: CalendarDate;
  readonly rateCents: bigint;
  readonly ratePer: string;
  readonly payCycle: PayFrequency;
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
  readonly ordinaryHundredths: bigint;
  readonly overtimeHundredths: bigint;
  readonly approved: boolean;
};

export type Away = {
  readonly id: string;
  readonly date: CalendarDate;
  readonly kind: LeaveKind | 'unpaid';
  readonly approved: boolean;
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
};

export type RunFacts = {
  readonly today: CalendarDate;
  readonly switchesOn: CalendarDate | undefined;
  readonly employments: readonly Employed[];
};

export type Assembled = {
  readonly pays: readonly {
    readonly employmentId: string;
    readonly pay: CalculatedPay;
    readonly hoursIds: readonly string[];
    readonly leaveIds: readonly string[];
  }[];
  readonly withoutHours: readonly string[];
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

function nationalHolidays(year: number): readonly CalendarDate[] {
  return [false, true].flatMap((otherwiseWorked) =>
    publicHolidaysFor({
      year,
      weekendDaysOtherwiseWorked: new Map(weekendHolidayDates(year).map((date) => [date, otherwiseWorked])),
      transferAgreed: false,
    }).map(({ date }) => date),
  );
}

function refusedPeriod({ frequency, from, to, payDate, anniversaryDayInPeriod }: RunRequest, { today, switchesOn }: RunFacts) {
  if (frequency === 'monthly' && Number(from.slice(8)) > 28) return 'a monthly period starts on one of the first 28 days of a month';
  if (periodEnd(frequency, from) !== to) return `a ${frequency} period that starts on ${from} ends on ${periodEnd(frequency, from)}`;
  if (to > today) return 'the period has not ended, so its hours are not all in';
  if (payDate < from) return 'the pay date is before the period';
  if (switchesOn && from < switchesOn) return `the period starts before the switch on ${switchesOn}`;
  const years = new Set([from, to].map((date) => Number(date.slice(0, 4))));
  const holiday = [...years].flatMap(nationalHolidays).find((date) => date >= from && date <= to);
  if (holiday || anniversaryDayInPeriod) {
    return `the period holds a public holiday${holiday ? ` (${holiday})` : ''}: a run does not work out holiday pay yet`;
  }
  return undefined;
}

const notice = (rate: string): DeductionNotice['deduct'] => {
  if (rate === 'default' || rate === 'reduced' || rate === 'nothing') return rate;
  const basisPoints = within(rate, 100n);
  if (basisPoints === undefined) throw new InvalidInput('invalid-rate', `the KiwiSaver rate ${rate} cannot be read`);
  return { basisPoints };
};

function minutesOf(hundredths: bigint): bigint {
  if (hundredths % 5n) throw new InvalidInput('invalid-amount', 'hours have to be whole minutes: enter them in steps of 0.05');
  return (hundredths * 60n) / 100n;
}

function payOf(employed: Employed, terms: Terms, request: RunRequest, today: CalendarDate): CalculatedPay | string | undefined {
  const { frequency, from, to, payDate } = request;
  const hours = inPeriod(employed.hours, request);
  const leave = inPeriod(employed.leave, request);
  if ([...hours, ...leave].some(({ approved }) => !approved)) return 'has hours or leave waiting for approval';
  if (leave.some(({ kind }) => kind !== 'unpaid')) return 'has paid leave in the period: a run does not work out leave pay yet';
  if (hours.some(({ overtimeHundredths }) => overtimeHundredths > 0n)) return 'has overtime, and no rate for it is kept';
  if (employed.ends && employed.ends <= to) return 'ends in the period, and a run does not work out final pay yet';
  if (terms.ratePer !== 'hour') return 'is not paid by the hour, which is all a run works out yet';
  const worked = hours.filter(({ ordinaryHundredths }) => ordinaryHundredths > 0n);
  if (!worked.length) return undefined;
  const declared = employed.declarations
    .filter(({ received }) => received <= payDate)
    .sort((one, other) => one.received.localeCompare(other.received))
    .at(-1);
  if (!declared) return 'has no tax code declaration received by the pay date';
  const notices = employed.declarations.flatMap(({ received, rate }) =>
    rate === null ? [] : [{ receivedOn: received, deduct: notice(rate) }],
  );
  return calculatePay({
    payDate,
    calculatedOn: today,
    period: { from, to },
    frequency,
    taxCode: parseTaxCode(declared.taxCode),
    bornOn: employed.bornOn,
    minimumWage: 'adult',
    payFixedBy: 'hour-or-piece',
    earnings: worked.map(({ date, ordinaryHundredths }) => ({
      kind: 'time',
      name: employed.role,
      workedOn: date,
      minutes: minutesOf(ordinaryHundredths),
      rate: nzd(terms.rateCents),
    })),
    endsEmployment: false,
    earlierPays: [],
    kiwisaver: {
      membership: declared.kiwisaver,
      notices,
      employerUsesReducedRate: false,
      contribution: 'on-top-of-pay',
    },
    esct: { thresholdAmount: nzd(declared.esctCents ?? 0n), pastEmployee: false },
    deductions: [],
  });
}

const paidOn = ({ starts, ends }: Employed, { from, to }: RunRequest) => starts <= to && (!ends || ends >= from);

export function assembleRun(request: RunRequest, facts: RunFacts): Assembled | { readonly refused: readonly string[] } {
  try {
    const period = refusedPeriod(request, facts);
    if (period) return { refused: [period] };
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return { refused: [error.message] };
  }
  const refused: string[] = [];
  const pays: Assembled['pays'][number][] = [];
  const withoutHours: string[] = [];
  const noHours: string[] = [];
  for (const employed of facts.employments.filter((one) => paidOn(one, request))) {
    const known = employed.terms.filter(({ dated }) => dated <= request.to).sort((one, other) => one.dated.localeCompare(other.dated));
    const terms = known.at(-1);
    const opening = employed.starts > request.from ? employed.starts : request.from;
    const changes = known.filter(({ dated }) => dated > opening);
    const during = [...known.filter(({ dated }) => dated <= opening).slice(-1), ...changes];
    const name = `${employed.employee} as ${employed.role}`;
    if (!terms) {
      refused.push(`${name}: has no terms of employment on record`);
      continue;
    }
    if (during.every(({ payCycle }) => payCycle !== request.frequency)) continue;
    if (changes.length) {
      refused.push(`${name}: has terms that change within the period`);
      continue;
    }
    try {
      const pay = payOf(employed, terms, request, facts.today);
      if (typeof pay === 'string') refused.push(`${name}: ${pay}`);
      else if (!pay) {
        withoutHours.push(employed.id);
        noHours.push(`${name}: has no hours in the period`);
      } else {
        const ids = (all: readonly { readonly id: string; readonly date: CalendarDate }[]) => inPeriod(all, request).map(({ id }) => id);
        pays.push({ employmentId: employed.id, pay, hoursIds: ids(employed.hours), leaveIds: ids(employed.leave) });
      }
    } catch (error) {
      if (!(error instanceof Refusal) && !(error instanceof InvalidInput)) throw error;
      refused.push(`${name}: ${error.message}`);
    }
  }
  if (!refused.length && !pays.length) refused.push('there is nothing to pay in this period', ...noHours);
  return refused.length ? { refused } : { pays, withoutHours };
}
