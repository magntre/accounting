import { addDays, type CalendarDate } from '../../run/dates.ts';
import { InvalidInput } from '../../run/invalid-input.ts';
import { nzd, type Money } from '../../run/money.ts';
import { ruleOn } from '../rules/dated.ts';
import { payeRules, type PayeRules, type PayFrequency } from '../rules/paye.ts';
import { checkCertificate, periodsPerYear, studentLoan, type Deductions } from './paye.ts';
import type { TaxCode } from './tax-code.ts';

export type EarlierPay = { readonly paidOn: CalendarDate; readonly gross: Money };

export type ExtraPay = {
  readonly payDate: CalendarDate;
  readonly frequency: PayFrequency;
  readonly taxCode: TaxCode;
  readonly extra: Money;
  readonly endsEmployment: boolean;
  readonly payments: readonly EarlierPay[];
  readonly periodPay: Money;
};

export type ExtraPayDeductions = Deductions & { readonly rateBasisPoints: bigint };

export function extraPayDeductions(pay: ExtraPay): ExtraPayDeductions {
  const { payDate, frequency, taxCode, extra, periodPay, payments } = pay;
  if ([extra, periodPay, ...payments.map(({ gross }) => gross)].some(({ minor }) => minor < 0n)) {
    throw new InvalidInput('invalid-amount', 'An extra pay and the pay around it cannot be negative.');
  }
  const { value: rules, source, status } = ruleOn(payeRules, payDate);
  checkCertificate(taxCode, payDate);
  const loanOn = (cents: bigint): bigint => studentLoan(rules, frequency, taxCode, cents / 100n);
  const floor = taxCode.kind === 'secondary' ? rules.secondaryFloorDollars[taxCode.code] * 100n : 0n;
  const beside = annualised(pay) + floor;
  const rate = rateFor(rules, taxCode, (beside + extra.minor) / 100n);
  const levied = taxCode.kind === 'tailored' ? 0n : levyLiable(rules, beside, extra.minor) * rules.levy.rateBasisPoints;
  return {
    paye: nzd((extra.minor * rate + levied) / 10_000n),
    studentLoan: nzd(loanOn(periodPay.minor + extra.minor) - loanOn(periodPay.minor)),
    rateBasisPoints: rate,
    rules: { source, status },
  };
}

function annualised({ payDate, frequency, endsEmployment, payments }: ExtraPay): bigint {
  const paid = payments.filter(({ paidOn }) => (endsEmployment ? paidOn < payDate : paidOn <= payDate));
  const latest = [...paid].sort((a, b) => b.paidOn.localeCompare(a.paidOn));
  const sum = (found: readonly EarlierPay[]): bigint => found.reduce((cents, { gross }) => cents + gross.minor, 0n);
  if (latest.length === 1) return sum(latest) * periodsPerYear[frequency];
  if (endsEmployment) return (sum(latest.slice(0, 2)) * periodsPerYear[frequency]) / 2n;
  const fourWeeksFrom = addDays(payDate, -27);
  const recent = latest.filter(({ paidOn }) => paidOn >= fourWeeksFrom);
  return sum(recent) * (frequency === 'monthly' && recent.length === 1 ? 12n : 13n);
}

function rateFor(rules: PayeRules, taxCode: TaxCode, grossedDollars: bigint): bigint {
  if (taxCode.kind === 'tailored') return taxCode.rateBasisPoints;
  if (taxCode.kind === 'no-notification') return rules.noNotificationBasisPoints;
  return rules.bands.find(({ upToDollars }) => upToDollars === null || grossedDollars <= upToDollars)!.rateBasisPoints;
}

function levyLiable({ levy, extraPayPastLevyMaximum }: PayeRules, beside: bigint, extra: bigint): bigint {
  const room = levy.maximumEarningsDollars * 100n - beside;
  if (extra <= room) return extra;
  return extraPayPastLevyMaximum === 'levy-on-the-part-below' && room > 0n ? room : 0n;
}
