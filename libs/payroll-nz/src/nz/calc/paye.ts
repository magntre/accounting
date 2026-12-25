import type { CalendarDate } from '../../run/dates.ts';
import { InvalidInput } from '../../run/invalid-input.ts';
import { nzd, type Money } from '../../run/money.ts';
import { ruleOn } from '../rules/dated.ts';
import { payeRules, type PayeRules, type PayFrequency } from '../rules/paye.ts';
import { checkRates, type TaxCode } from './tax-code.ts';

export const periodsPerYear: Readonly<Record<PayFrequency, bigint>> = {
  weekly: 52n,
  fortnightly: 26n,
  'four-weekly': 13n,
  monthly: 12n,
};

export type PayPeriod = {
  readonly payDate: CalendarDate;
  readonly frequency: PayFrequency;
  readonly taxCode: TaxCode;
  readonly gross: Money;
};

export type Deductions = {
  readonly paye: Money;
  readonly studentLoan: Money;
  readonly rules: { readonly source: string; readonly status: 'draft' | 'final' };
};

export function deductionsFor({ payDate, frequency, taxCode, gross }: PayPeriod): Deductions {
  if (gross.minor < 0n) throw new InvalidInput('invalid-amount', 'Gross pay for a pay period cannot be negative.');
  const { value: rules, source, status } = ruleOn(payeRules, payDate);
  checkCertificate(taxCode, payDate);
  const wholeDollars = gross.minor / 100n;
  return {
    paye: nzd(paye(rules, frequency, taxCode, gross.minor)),
    studentLoan: nzd(studentLoan(rules, frequency, taxCode, wholeDollars)),
    rules: { source, status },
  };
}

export function checkCertificate(taxCode: TaxCode, payDate: CalendarDate): void {
  if (taxCode.kind !== 'tailored') return;
  checkRates(taxCode);
  if (payDate < taxCode.from || payDate > taxCode.to) {
    throw new InvalidInput('invalid-tax-code', 'The certificate does not cover this pay date: use the code on the IR330.');
  }
}

function paye(rules: PayeRules, frequency: PayFrequency, taxCode: TaxCode, grossCents: bigint): bigint {
  const wholeDollars = grossCents / 100n;
  if (taxCode.kind === 'tailored') return flat(wholeDollars, taxCode.rateBasisPoints);
  if (taxCode.kind === 'no-notification') return flat(wholeDollars, rules.noNotificationBasisPoints + rules.levy.rateBasisPoints);
  if (taxCode.kind === 'secondary') return flat(wholeDollars, rules.secondaryBasisPoints[taxCode.code] + rules.levy.rateBasisPoints);
  const periods = periodsPerYear[frequency];
  const annualDollars = (grossCents * periods) / 100n;
  let annual = incomeTax(rules, annualDollars) + levy(rules, annualDollars);
  if (taxCode.code === 'ME') annual -= independentEarnerCredit(rules, annualDollars);
  const weeklyCents = annual / (52n * 100n);
  return (weeklyCents * 52n) / periods;
}

function flat(wholeDollars: bigint, basisPoints: bigint): bigint {
  return (wholeDollars * basisPoints) / 100n;
}

function incomeTax({ bands }: PayeRules, annualDollars: bigint): bigint {
  const band = bands.find(({ upToDollars }) => upToDollars === null || annualDollars <= upToDollars)!;
  return annualDollars * band.rateBasisPoints - band.subtractCents * 100n;
}

function levy({ levy: { rateBasisPoints, maximumEarningsDollars, maximumCents } }: PayeRules, annualDollars: bigint): bigint {
  return annualDollars < maximumEarningsDollars ? annualDollars * rateBasisPoints : maximumCents * 100n;
}

function independentEarnerCredit({ independentEarnerCredit: credit }: PayeRules, annualDollars: bigint): bigint {
  if (annualDollars < credit.fromDollars || annualDollars >= credit.belowDollars) return 0n;
  const excess = annualDollars > credit.reducesAboveDollars ? annualDollars - credit.reducesAboveDollars : 0n;
  return credit.fullCents * 100n - excess * credit.reductionBasisPoints;
}

export function studentLoan(rules: PayeRules, frequency: PayFrequency, taxCode: TaxCode, wholeDollars: bigint): bigint {
  if (taxCode.kind === 'no-notification' || !taxCode.studentLoan) return 0n;
  const { thresholdCents, rateBasisPoints } = rules.studentLoan;
  const [rate, aboveThreshold] =
    taxCode.kind === 'tailored'
      ? [taxCode.studentLoan.rateBasisPoints, taxCode.studentLoan.aboveThreshold]
      : [rateBasisPoints, taxCode.kind === 'main'];
  const over = wholeDollars * 100n - (aboveThreshold ? thresholdCents[frequency] : 0n);
  return over > 0n ? (over * rate) / 10_000n : 0n;
}
