import { addYears, type CalendarDate } from '../../run/dates.ts';
import { InvalidInput } from '../../run/invalid-input.ts';
import { nzd, type Money } from '../../run/money.ts';
import { Refusal } from '../refusals.ts';
import { ruleOn } from '../rules/dated.ts';
import { minimumWagePerHour, type MinimumWage } from '../rules/minimum-wage.ts';
import type { PayFrequency } from '../rules/paye.ts';
import { roundedUp } from './earnings.ts';
import { extraPayDeductions, type EarlierPay } from './extra-pay.ts';
import { esctOn, esctRate, kiwisaverContributions, type DeductionNotice, type Membership } from './kiwisaver.ts';
import { deductionsFor } from './paye.ts';
import type { TaxCode } from './tax-code.ts';

export type LeaveKind = 'annual' | 'public-holiday' | 'alternative' | 'sick' | 'bereavement' | 'family-violence';

export type Earning =
  | {
      readonly kind: 'time';
      readonly name: string;
      readonly workedOn: CalendarDate;
      readonly minutes: bigint;
      readonly rate: Money;
    }
  | {
      readonly kind: 'leave';
      readonly leave: LeaveKind;
      readonly amount: Money;
      readonly minutes: bigint;
      readonly takenOn?: CalendarDate;
      readonly worked?: boolean;
    }
  | {
      readonly kind: 'other-pay';
      readonly name: string;
      readonly amount: Money;
      readonly minutes: bigint | 'not-wages' | 'for-minutes-on-other-lines';
    }
  | { readonly kind: 'extra'; readonly name: string; readonly amount: Money }
  | { readonly kind: 'acc-weekly-compensation'; readonly amount: Money; readonly employerContributes: boolean }
  | { readonly kind: NotWorkedOut; readonly amount: Money };

const notWorkedOut = ['accommodation-benefit', 'overseas-living-costs', 'alternative-holiday-exchanged'] as const;

type NotWorkedOut = (typeof notWorkedOut)[number];

export type OtherDeduction = {
  readonly name: string;
  readonly amount: Money;
  readonly authority: 'written-consent' | 'required-by-law' | null;
};

export type PayRun = {
  readonly payDate: CalendarDate;
  readonly calculatedOn: CalendarDate;
  readonly period: { readonly from: CalendarDate; readonly to: CalendarDate };
  readonly frequency: PayFrequency;
  readonly taxCode: TaxCode;
  readonly bornOn: CalendarDate;
  readonly minimumWage: keyof MinimumWage | 'exemption-permit';
  readonly lowerWageConditionsMet?: boolean;
  readonly earnings: readonly Earning[];
  readonly endsEmployment: boolean;
  readonly earlierPays: readonly EarlierPay[];
  readonly kiwisaver: {
    readonly membership: Membership;
    readonly notices: readonly DeductionNotice[];
    readonly employerUsesReducedRate: boolean;
    readonly contribution: 'on-top-of-pay' | 'inside-the-pay-agreed';
  };
  readonly esct: { readonly thresholdAmount: Money; readonly pastEmployee: boolean };
  readonly deductions: readonly OtherDeduction[];
};

export type PaidLine =
  | { readonly kind: 'time'; readonly name: string; readonly minutes: bigint; readonly rate: Money; readonly amount: Money }
  | Exclude<Earning, { readonly kind: 'time' | NotWorkedOut }>;

export type Rules = { readonly source: string; readonly status: 'draft' | 'final' };

export type Notice = {
  readonly code: 'leave-below-minimum-wage';
  readonly leave: LeaveKind;
  readonly minutes: bigint;
  readonly amount: Money;
  readonly minimum: Money;
};

export type CalculatedPay = {
  readonly payDate: CalendarDate;
  readonly period: PayRun['period'];
  readonly lines: readonly PaidLine[];
  readonly gross: Money;
  readonly frequency: PayFrequency;
  readonly taxCode: TaxCode;
  readonly paye: Money;
  readonly extraPayRateBasisPoints: bigint | null;
  readonly studentLoan: Money;
  readonly kiwisaverEmployee: Money;
  readonly deductions: readonly { readonly name: string; readonly amount: Money }[];
  readonly net: Money;
  readonly kiwisaverEmployer: Money;
  readonly esct: Money;
  readonly rules: readonly Rules[];
  readonly notices: readonly Notice[];
};

const startingOutFromAge = 16;
const adultFromAge = 20;

export function calculatePay(run: PayRun): CalculatedPay {
  check(run);
  checkMinimumForWork(run);
  const notices = leaveBelowMinimum(run);
  const { payDate, frequency, taxCode, endsEmployment } = run;
  const lines = paidLines(run.earnings);
  const extra = sum(lines.filter(({ kind }) => kind === 'extra'));
  const gross = sum(lines);
  const periodPay = gross - extra;
  if (periodPay > 0n && run.earlierPays.some(({ paidOn }) => paidOn >= payDate)) {
    throw new InvalidInput('invalid-date', 'Earlier pays are those before this one: leave this pay out, as it is added for you.');
  }

  if (extra > 0n && periodPay === 0n && taxCode.kind !== 'no-notification' && taxCode.studentLoan) {
    throw new Refusal('student-loan-on-extra-pay-alone');
  }

  const tax = deductionsFor({ payDate, frequency, taxCode, gross: nzd(periodPay) });
  const onExtra =
    extra > 0n
      ? extraPayDeductions({
          payDate,
          frequency,
          taxCode,
          endsEmployment,
          extra: nzd(extra),
          periodPay: nzd(periodPay),
          payments: periodPay > 0n ? [...run.earlierPays, { paidOn: payDate, gross: nzd(periodPay) }] : run.earlierPays,
        })
      : null;
  const paye = tax.paye.minor + (onExtra?.paye.minor ?? 0n);
  const studentLoan = tax.studentLoan.minor + (onExtra?.studentLoan.minor ?? 0n);

  const kiwisaver = kiwisaverContributions({
    ...run.kiwisaver,
    payDate,
    calculatedOn: run.calculatedOn,
    bornOn: run.bornOn,
    deductionBase: nzd(gross),
    employerBase: nzd(gross - sum(lines.filter((line) => line.kind === 'acc-weekly-compensation' && !line.employerContributes))),
  });
  const esct = esctOn(kiwisaver.employer, esctRate({ ...run.esct, payDate }));

  const deductions = run.deductions.map(({ name, amount }) => ({ name, amount }));
  const net = gross - paye - studentLoan - kiwisaver.employee.minor - sum(deductions);
  if (net < 0n) throw new InvalidInput('invalid-amount', 'The deductions come to more than the pay: lower or leave out a deduction.');

  return {
    payDate,
    period: run.period,
    lines,
    gross: nzd(gross),
    frequency: run.frequency,
    taxCode: run.taxCode,
    paye: nzd(paye),
    extraPayRateBasisPoints: onExtra?.rateBasisPoints ?? null,
    studentLoan: nzd(studentLoan),
    kiwisaverEmployee: kiwisaver.employee,
    deductions,
    net: nzd(net),
    kiwisaverEmployer: kiwisaver.employer,
    esct,
    rules: [tax.rules, kiwisaver.rules],
    notices,
  };
}

function check(run: PayRun): void {
  const { period, earnings, deductions, kiwisaver } = run;
  if (kiwisaver.contribution === 'inside-the-pay-agreed') throw new Refusal('kiwisaver-inside-the-pay');
  if (deductions.some(({ authority }) => authority === null)) throw new Refusal('deduction-without-consent');
  if (run.minimumWage === 'exemption-permit') throw new Refusal('minimum-wage-exemption-permit');
  if (period.from > period.to) throw new InvalidInput('invalid-date', 'A pay period cannot end before it starts.');
  const amounts = [
    ...earnings.map((earning) => (earning.kind === 'time' ? earning.rate : earning.amount)),
    ...deductions.map(({ amount }) => amount),
  ];
  if (amounts.some(({ minor }) => minor < 0n)) {
    throw new InvalidInput('invalid-amount', 'A rate, an earning or a deduction cannot be negative.');
  }
  for (const earning of earnings) {
    checkKind(run, earning);
    if (earning.kind === 'leave') checkLeave(run, earning);
    if (earning.kind === 'leave' || earning.kind === 'other-pay') checkMinutes(earning);
    if (earning.kind !== 'time') continue;
    if (earning.minutes < 0n) throw new InvalidInput('invalid-amount', 'Time worked cannot be negative.');
    if (earning.workedOn < period.from || earning.workedOn > period.to) {
      throw new InvalidInput('invalid-date', 'Time worked has to be dated within the pay period.');
    }
  }
}

const paidOutAtTheEnd: readonly LeaveKind[] = ['annual', 'alternative', 'public-holiday'];

function checkKind(run: PayRun, earning: Earning): void {
  if (isNotWorkedOut(earning)) throw new Refusal(earning.kind);
  if (earning.kind === 'acc-weekly-compensation' && typeof earning.employerContributes !== 'boolean') {
    throw new InvalidInput('invalid-choice', 'Say whether the employer contributes to KiwiSaver on the ACC weekly compensation.');
  }
}

type LeaveLine = Extract<Earning, { readonly kind: 'leave' }>;

function checkLeave({ endsEmployment, period, earlierPays }: PayRun, { leave, takenOn, worked }: LeaveLine): void {
  if (leave === 'public-holiday' && typeof worked !== 'boolean') {
    throw new InvalidInput('invalid-choice', 'Say whether the public holiday was worked.');
  }
  if (leave !== 'public-holiday' && worked) {
    throw new InvalidInput('invalid-choice', 'Only a public holiday line can be for time worked.');
  }
  const lumpSum = endsEmployment && paidOutAtTheEnd.includes(leave);
  if (takenOn === undefined) {
    if (lumpSum) throw new Refusal('holiday-lump-sum-as-leave');
    return;
  }
  const inPeriod = takenOn >= period.from && takenOn <= period.to;
  const paidLate = takenOn < period.from && earlierPays.length > 0 && earlierPays.every(({ paidOn }) => paidOn < takenOn);
  const paidAhead = takenOn > period.to && leave === 'annual' && !endsEmployment;
  if (inPeriod || paidLate || paidAhead) return;
  if (lumpSum) throw new Refusal('holiday-lump-sum-as-leave');
  throw new InvalidInput(
    'invalid-date',
    'Leave was taken in the pay period, or before it and after the last pay. Only annual holidays are paid ahead.',
  );
}

function checkMinutes(earning: Extract<Earning, { readonly kind: 'leave' | 'other-pay' }>): void {
  const { kind, minutes } = earning;
  if (kind === 'other-pay' && (minutes === 'not-wages' || minutes === 'for-minutes-on-other-lines')) return;
  if (typeof minutes !== 'bigint' || minutes <= 0n) {
    throw new InvalidInput('invalid-choice', 'Give the minutes paid for each wage and leave line, or say that another line is not wages.');
  }
}

function checkMinimumForWork(run: PayRun): void {
  let paid = 0n;
  let least = 0n;
  const count = (minutes: bigint, paidCentMinutes: bigint, on: CalendarDate) => {
    const rate = minimumRate(run, on);
    if (rate === null) return;
    paid += paidCentMinutes;
    least += minutes * rate;
  };
  let minutesGiven = false;
  let forMinutesElsewhere = 0n;
  for (const earning of run.earnings) {
    if (earning.kind === 'time') {
      minutesGiven ||= earning.minutes > 0n;
      count(earning.minutes, earning.minutes * earning.rate.minor, earning.workedOn);
    } else if (earning.kind === 'leave') {
      minutesGiven = true;
      if (earning.worked) count(earning.minutes, earning.amount.minor * 60n, earning.takenOn ?? run.period.to);
    } else if (earning.kind === 'other-pay') {
      if (earning.minutes === 'for-minutes-on-other-lines') forMinutesElsewhere += earning.amount.minor * 60n;
      else if (earning.minutes !== 'not-wages') {
        minutesGiven = true;
        count(earning.minutes, earning.amount.minor * 60n, run.period.to);
      }
    }
  }
  if (forMinutesElsewhere > 0n && !minutesGiven) {
    throw new InvalidInput('invalid-choice', 'Give on another line the minutes that pay without minutes of its own is for.');
  }
  if (paid + forMinutesElsewhere < least) throw new Refusal('below-minimum-wage');
}

function leaveBelowMinimum(run: PayRun): readonly Notice[] {
  return run.earnings.flatMap((earning) => {
    if (earning.kind !== 'leave' || earning.worked) return [];
    const { leave, minutes, amount, takenOn } = earning;
    const rate = minimumRate(run, takenOn ?? run.period.to);
    if (rate === null || amount.minor * 60n >= minutes * rate) return [];
    return [{ code: 'leave-below-minimum-wage' as const, leave, minutes, amount, minimum: nzd(roundedUp(minutes * rate, 60n)) }];
  });
}

function minimumRate({ bornOn, minimumWage, lowerWageConditionsMet }: PayRun, on: CalendarDate): bigint | null {
  if (addYears(bornOn, startingOutFromAge) > on) return null;
  const adult = addYears(bornOn, adultFromAge) <= on;
  if ((minimumWage === 'startingOut' && adult) || (minimumWage === 'training' && !adult)) {
    throw new InvalidInput('invalid-rate', 'The starting-out wage is for ages 16 to 19, and the training wage from 20.');
  }
  if (minimumWage !== 'adult' && lowerWageConditionsMet !== true) throw new Refusal('lower-wage-conditions-not-confirmed');
  return ruleOn(minimumWagePerHour, on).value[minimumWage as keyof MinimumWage].minor;
}

function paidLines(earnings: readonly Earning[]): readonly PaidLine[] {
  const time = new Map<string, { name: string; minutes: bigint; rate: Money }>();
  for (const earning of earnings) {
    if (earning.kind !== 'time') continue;
    const { name, minutes, rate } = earning;
    const key = JSON.stringify([name, String(rate.minor)]);
    time.set(key, { name, rate, minutes: (time.get(key)?.minutes ?? 0n) + minutes });
  }
  return [
    ...Array.from(time.values(), ({ name, minutes, rate }) => ({
      kind: 'time' as const,
      name,
      minutes,
      rate,
      amount: nzd(roundedUp(minutes * rate.minor, 60n)),
    })),
    ...earnings.filter(isPaidAsGiven),
  ];
}

function isPaidAsGiven(earning: Earning): earning is Exclude<PaidLine, { readonly kind: 'time' }> {
  return earning.kind !== 'time' && !isNotWorkedOut(earning);
}

function isNotWorkedOut(earning: Earning): earning is Extract<Earning, { readonly kind: NotWorkedOut }> {
  return (notWorkedOut as readonly string[]).includes(earning.kind);
}

function sum(found: readonly { readonly amount: Money }[]): bigint {
  return found.reduce((cents, { amount }) => cents + amount.minor, 0n);
}
