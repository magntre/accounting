import { addYears, type CalendarDate } from '../../run/dates.ts';
import { InvalidInput } from '../../run/invalid-input.ts';
import { nzd, type Money } from '../../run/money.ts';
import { ruleOn } from '../rules/dated.ts';
import { esctRules, kiwisaverRules, type KiwisaverRules } from '../rules/kiwisaver.ts';

export type DeductionNotice = {
  readonly receivedOn: CalendarDate;
  readonly deduct: 'default' | 'reduced' | 'nothing' | { readonly basisPoints: bigint };
};

export type Membership = 'member' | 'to-be-enrolled' | 'not-a-member';

const memberships: readonly Membership[] = ['member', 'to-be-enrolled', 'not-a-member'];

export type KiwisaverPayment = {
  readonly membership: Membership;
  readonly payDate: CalendarDate;
  readonly calculatedOn: CalendarDate;
  readonly bornOn: CalendarDate;
  readonly deductionBase: Money;
  readonly employerBase: Money;
  readonly notices: readonly DeductionNotice[];
  readonly employerUsesReducedRate: boolean;
  readonly contribution: 'on-top-of-pay' | 'inside-the-pay-agreed';
};

export type Contributions = {
  readonly gross: Money;
  readonly employee: Money;
  readonly employer: Money;
  readonly rules: { readonly source: string; readonly status: 'draft' | 'final' };
};

export function kiwisaverContributions(payment: KiwisaverPayment): Contributions {
  const { membership, payDate, calculatedOn, bornOn, deductionBase, employerBase, notices, contribution } = payment;
  if (!memberships.includes(membership)) {
    throw new InvalidInput('invalid-choice', 'Say whether the employee is a KiwiSaver member, to be enrolled or not a member.');
  }
  refuseNegative(deductionBase, employerBase);
  const { value: rules, source, status } = ruleOn(kiwisaverRules, payDate);
  const notice = notices
    .filter(({ receivedOn }) => receivedOn < calculatedOn)
    .sort((a, b) => a.receivedOn.localeCompare(b.receivedOn))
    .at(-1);
  const deduct = membership === 'not-a-member' ? 'nothing' : (notice?.deduct ?? 'default');
  const employeeRate = deductionRate(rules, deduct);
  const oldEnough = addYears(bornOn, rules.employerFromAge) <= payDate;
  const tooOld = addYears(bornOn, rules.employerBelowAge) <= payDate;
  const useReduced = deduct === 'reduced' && payment.employerUsesReducedRate;
  const employerRate =
    deduct === 'nothing' || !oldEnough || tooOld ? 0n : useReduced ? rules.reducedBasisPoints : rules.employerBasisPoints;

  let gross = deductionBase.minor;
  let employer = (employerBase.minor * employerRate) / 10_000n;
  if (contribution === 'inside-the-pay-agreed') {
    if (deductionBase.minor !== employerBase.minor) {
      throw new InvalidInput('invalid-amount', 'A package that includes the contribution needs one base for both.');
    }
    employer = (deductionBase.minor * employerRate) / (10_000n + employerRate);
    gross = deductionBase.minor - employer;
  }
  return {
    gross: nzd(gross),
    employee: nzd((gross * employeeRate) / 10_000n),
    employer: nzd(employer),
    rules: { source, status },
  };
}

function deductionRate(rules: KiwisaverRules, deduct: DeductionNotice['deduct']): bigint {
  if (deduct === 'nothing') return 0n;
  if (deduct === 'default') return rules.defaultBasisPoints;
  if (deduct === 'reduced') return rules.reducedBasisPoints;
  if (!rules.electableBasisPoints.includes(deduct.basisPoints)) {
    throw new InvalidInput('invalid-rate', 'Not a KiwiSaver rate: use 3.5, 4, 6, 8 or 10%, or a temporary reduction.');
  }
  return deduct.basisPoints;
}

export type EsctEmployee = {
  readonly payDate: CalendarDate;
  readonly thresholdAmount: Money;
  readonly pastEmployee: boolean;
};

export function esctRate({ payDate, thresholdAmount, pastEmployee }: EsctEmployee): bigint {
  refuseNegative(thresholdAmount);
  const { value: rules } = ruleOn(esctRules, payDate);
  if (pastEmployee) return rules.pastEmployeeBasisPoints;
  const dollars = thresholdAmount.minor / 100n;
  return rules.bands.find(({ upToDollars }) => upToDollars === null || dollars <= upToDollars)!.rateBasisPoints;
}

function refuseNegative(...amounts: readonly Money[]): void {
  if (amounts.some(({ minor }) => minor < 0n)) {
    throw new InvalidInput('invalid-amount', 'Pay and contributions that KiwiSaver is worked out on cannot be negative.');
  }
}

export function esctOn(contribution: Money, rateBasisPoints: bigint): Money {
  refuseNegative(contribution);
  return nzd(((contribution.minor / 100n) * rateBasisPoints) / 100n);
}
