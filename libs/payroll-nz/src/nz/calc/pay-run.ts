import { addDays, addYears, daysFromTo, type CalendarDate } from '../../run/dates.ts';
import { InvalidInput } from '../../run/invalid-input.ts';
import { nzd, type Money } from '../../run/money.ts';
import { Refusal } from '../refusals.ts';
import { ruleOn } from '../rules/dated.ts';
import { kiwisaverRules } from '../rules/kiwisaver.ts';
import { minimumWageRates, type MinimumRates, type MinimumWage } from '../rules/minimum-wage.ts';
import { payeRules, type PayFrequency } from '../rules/paye.ts';
import { roundedUp } from './earnings.ts';
import { extraPayDeductions, type EarlierPay } from './extra-pay.ts';
import { esctOn, esctRate, kiwisaverContributions, type DeductionNotice, type Membership } from './kiwisaver.ts';
import { deductionsFor } from './paye.ts';
import type { TaxCode } from './tax-code.ts';

export type LeaveKind = 'annual' | 'public-holiday' | 'alternative' | 'sick' | 'bereavement' | 'family-violence';

export type PartDay = 'sick-day' | 'paid' | 'unpaid';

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
      readonly partDay?: PartDay;
      readonly worked?: boolean;
      readonly asAt?: CalendarDate;
    }
  | {
      readonly kind: 'other-pay';
      readonly name: string;
      readonly amount: Money;
      readonly minutes: bigint | 'not-wages' | 'for-minutes-on-other-lines';
      readonly workedOn?: CalendarDate;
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
  readonly provides?: Provided;
  readonly agreedCashValue?: Money;
};

type Provided = keyof typeof percentOfMinimumWage;

const percentOfMinimumWage = { board: 15n, lodging: 5n };

export type PayRun = {
  readonly payDate: CalendarDate;
  readonly calculatedOn: CalendarDate;
  readonly period: { readonly from: CalendarDate; readonly to: CalendarDate };
  readonly frequency: PayFrequency;
  readonly taxCode: TaxCode;
  readonly bornOn: CalendarDate;
  readonly minimumWage: keyof MinimumWage | 'exemption-permit';
  readonly lowerWageConditionsMet?: boolean;
  readonly payFixedBy: 'hour-or-piece' | 'day' | 'week' | 'other';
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
  readonly minutes: bigint;
  readonly amount: Money;
  readonly minimum: Money;
} & (
  | { readonly code: 'leave-below-minimum-wage'; readonly leave: LeaveKind }
  | { readonly code: 'pay-below-the-minimum-for-the-unit'; readonly unit: Unit; readonly from: CalendarDate }
);

type Unit = 'day' | 'week' | 'fortnight';

type PayUnit = { readonly name: Unit; readonly days: number; readonly minutes: bigint };

const payUnits: Record<PayRun['payFixedBy'], PayUnit | null> = {
  'hour-or-piece': null,
  day: { name: 'day', days: 1, minutes: 8n * 60n },
  week: { name: 'week', days: 7, minutes: 40n * 60n },
  other: { name: 'fortnight', days: 14, minutes: 80n * 60n },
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

export const agesReadInPeriod = [startingOutFromAge];

export function agesReadOnPayDate(payDate: CalendarDate): number[] {
  const { employerFromAge, employerBelowAge } = ruleOn(kiwisaverRules, payDate).value;
  return [employerFromAge, employerBelowAge];
}

export function calculatePay(run: PayRun): CalculatedPay {
  check(run);
  checkMinimumForWork(run);
  checkBoardAndLodging(run);
  const notices = [...leaveBelowMinimum(run), ...payBelowTheUnit(run)];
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
  checkPayUnit(run);
  const amounts = [
    ...earnings.map((earning) => (earning.kind === 'time' ? earning.rate : earning.amount)),
    ...deductions.flatMap(({ amount, agreedCashValue }) => (agreedCashValue ? [amount, agreedCashValue] : [amount])),
  ];
  if (amounts.some(({ minor }) => minor < 0n)) {
    throw new InvalidInput('invalid-amount', 'A rate, an earning or a deduction cannot be negative.');
  }
  for (const earning of earnings) {
    checkKind(run, earning);
    if (earning.kind === 'leave') checkLeave(run, earning);
    if (earning.kind === 'leave' || earning.kind === 'other-pay') checkMinutes(earning);
    if (earning.kind === 'time' && earning.minutes < 0n) throw new InvalidInput('invalid-amount', 'Time worked cannot be negative.');
    if (earning.kind !== 'time' && earning.kind !== 'other-pay') continue;
    if (earning.workedOn !== undefined && (earning.workedOn < period.from || earning.workedOn > period.to)) {
      throw new InvalidInput('invalid-date', 'Time worked has to be dated within the pay period.');
    }
  }
}

function checkPayUnit({ payFixedBy, period }: PayRun): void {
  if (!Object.hasOwn(payUnits, payFixedBy)) {
    throw new InvalidInput('invalid-choice', 'Say whether pay is fixed by the hour or piece work, by the day, by the week or otherwise.');
  }
  const unit = payUnits[payFixedBy];
  if (unit && daysFromTo(period.from, period.to) % unit.days !== 0) throw new Refusal('pay-period-not-whole-weeks-or-fortnights');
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

type TimedLine = {
  readonly minutes: bigint;
  readonly centMinutes: bigint;
  readonly on: CalendarDate;
  readonly dated: boolean;
  readonly worked: boolean;
};

function timedLines({ earnings, period }: PayRun): readonly TimedLine[] {
  return earnings.flatMap((earning): TimedLine[] => {
    if (earning.kind === 'time') {
      const { minutes, rate, workedOn } = earning;
      return [{ minutes, centMinutes: minutes * rate.minor, on: workedOn, dated: true, worked: true }];
    }
    if (earning.kind !== 'leave' && earning.kind !== 'other-pay') return [];
    const { minutes, amount } = earning;
    if (typeof minutes !== 'bigint' || (earning.kind === 'leave' && earning.partDay === 'unpaid')) return [];
    const date = earning.kind === 'leave' ? earning.takenOn : earning.workedOn;
    const worked = earning.kind === 'other-pay' || earning.worked === true;
    return [{ minutes, centMinutes: amount.minor * 60n, on: date ?? period.to, dated: date !== undefined, worked }];
  });
}

function checkMinimumForWork(run: PayRun): void {
  const timed = timedLines(run);
  let short = 0n;
  for (const together of testedTogether(run, timed.filter(({ worked }) => worked))) {
    let below = 0n;
    for (const { minutes, centMinutes, on } of together) {
      const rate = minimumRate(run, on);
      if (rate !== null) below += minutes * rate - centMinutes;
    }
    if (below > 0n) short += below;
  }
  const forMinutesElsewhere = sum(
    run.earnings.filter((earning) => earning.kind === 'other-pay').filter(({ minutes }) => minutes === 'for-minutes-on-other-lines'),
  );
  if (forMinutesElsewhere > 0n && !timed.some(({ minutes }) => minutes > 0n)) {
    throw new InvalidInput('invalid-choice', 'Give on another line the minutes that pay without minutes of its own is for.');
  }
  if (forMinutesElsewhere * 60n < short) throw new Refusal('below-minimum-wage');
}

function testedTogether(run: PayRun, worked: readonly TimedLine[]): readonly (readonly TimedLine[])[] {
  const unit = payUnits[run.payFixedBy];
  if (!unit) return worked.map((line) => [line]);
  const severalUnits = daysFromTo(run.period.from, run.period.to) > unit.days;
  if (severalUnits && worked.some(({ dated }) => !dated)) {
    throw new InvalidInput('invalid-date', `Date each line of work (workedOn, or takenOn for leave), as the pay period holds more than one ${unit.name}.`);
  }
  return Array.from(byUnit(run, unit, worked).values());
}

function byUnit({ period }: PayRun, { days }: PayUnit, lines: readonly TimedLine[]): ReadonlyMap<number, readonly TimedLine[]> {
  return Map.groupBy(lines, ({ on }) => Math.floor((daysFromTo(period.from, on) - 1) / days));
}

function payBelowTheUnit(run: PayRun): readonly Notice[] {
  const unit = payUnits[run.payFixedBy];
  if (!unit) return [];
  const inPeriod = timedLines(run).filter(({ on }) => on >= run.period.from && on <= run.period.to);
  return Array.from(byUnit(run, unit, inPeriod)).flatMap(([index, lines]): Notice[] => {
    const from = addDays(run.period.from, index * unit.days);
    const lastWorked = lines.flatMap(({ on, worked }) => (worked ? [on] : [])).sort().at(-1);
    if (lastWorked === undefined) return [];
    const minimum = minimumRates(run, lastWorked)?.[unit.name];
    let minutes = 0n;
    let centMinutes = 0n;
    for (const line of lines) {
      if (line.worked) minutes += line.minutes;
      centMinutes += line.centMinutes;
    }
    if (!minimum || minutes >= unit.minutes || centMinutes >= minimum.minor * 60n) return [];
    const amount = nzd(roundedUp(centMinutes, 60n));
    return [{ code: 'pay-below-the-minimum-for-the-unit', unit: unit.name, from, minutes, amount, minimum }];
  });
}

function checkBoardAndLodging(run: PayRun): void {
  if (run.deductions.some(({ provides, agreedCashValue }) => agreedCashValue !== undefined && provides === undefined)) {
    throw new InvalidInput('invalid-choice', 'Only board or lodging has an agreed cash value.');
  }
  for (const provided of Object.keys(percentOfMinimumWage) as Provided[]) {
    const [deduction, another] = run.deductions.filter(({ provides }) => provides === provided);
    if (another) throw new InvalidInput('invalid-choice', 'Give one deduction for board and one for lodging.');
    if (!deduction) continue;
    const cap = deduction.agreedCashValue?.minor ?? shareOfMinimumWage(run, percentOfMinimumWage[provided]);
    if (cap !== null && deduction.amount.minor > cap) throw new Refusal('board-or-lodging-over-the-cap');
  }
}

function shareOfMinimumWage(run: PayRun, percent: bigint): bigint | null {
  if (minimumRate(run, run.period.to) === null) return null;
  let centMinutes = 0n;
  for (const line of timedLines(run)) {
    const atMinimum = line.minutes * (minimumRate(run, line.on) ?? 0n);
    centMinutes += line.worked || atMinimum < line.centMinutes ? atMinimum : line.centMinutes;
  }
  return (centMinutes * percent) / (100n * 60n);
}

function leaveBelowMinimum(run: PayRun): readonly Notice[] {
  return run.earnings.flatMap((earning) => {
    if (earning.kind !== 'leave' || earning.worked || earning.partDay === 'unpaid') return [];
    const { leave, minutes, amount, takenOn } = earning;
    const rate = minimumRate(run, takenOn ?? run.period.to);
    if (rate === null || amount.minor * 60n >= minutes * rate) return [];
    return [{ code: 'leave-below-minimum-wage' as const, leave, minutes, amount, minimum: nzd(roundedUp(minutes * rate, 60n)) }];
  });
}

function minimumRate(run: PayRun, on: CalendarDate): bigint | null {
  return minimumRates(run, on)?.hour.minor ?? null;
}

function minimumRates({ bornOn, minimumWage: grade, lowerWageConditionsMet }: PayRun, on: CalendarDate): MinimumRates | null {
  if (addYears(bornOn, startingOutFromAge) > on) return null;
  const adult = addYears(bornOn, adultFromAge) <= on;
  if ((grade === 'startingOut' && adult) || (grade === 'training' && !adult)) {
    throw new InvalidInput('invalid-rate', 'The starting-out wage is for ages 16 to 19, and the training wage from 20.');
  }
  if (grade !== 'adult' && lowerWageConditionsMet !== true) throw new Refusal('lower-wage-conditions-not-confirmed');
  return ruleOn(minimumWageRates, on).value[grade as keyof MinimumWage];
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

export function extraPayTaxedAtLowestRate({ payDate, extraPayRateBasisPoints }: CalculatedPay): boolean {
  return extraPayRateBasisPoints === ruleOn(payeRules, payDate).value.bands[0]!.rateBasisPoints;
}
