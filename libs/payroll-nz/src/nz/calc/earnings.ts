import { addDays, type CalendarDate } from '../../run/dates.ts';
import { InvalidInput } from '../../run/invalid-input.ts';
import type { Money } from '../../run/money.ts';

export type PaymentKind =
  | 'time-worked'
  | 'paid-leave'
  | 'other-pay'
  | 'reimbursement'
  | 'employer-superannuation'
  | 'acc-weekly-compensation'
  | 'cash-up';

export type Payment = {
  readonly earnedOn: CalendarDate;
  readonly amount: Money;
  readonly kind: PaymentKind;
  readonly contractual: boolean;
  readonly regular: boolean;
};

const grossKinds: readonly PaymentKind[] = ['time-worked', 'paid-leave', 'other-pay'];

export function isGrossEarnings({ kind, contractual }: Payment): boolean {
  return contractual && grossKinds.includes(kind);
}

export function sinceEmployed(payments: readonly Payment[], employedSince: CalendarDate): readonly Payment[] {
  return payments.filter(({ earnedOn }) => earnedOn >= employedSince);
}

export function grossBetween(payments: readonly Payment[], from: CalendarDate, to: CalendarDate): readonly Payment[] {
  return payments.filter((payment) => isGrossEarnings(payment) && from <= payment.earnedOn && payment.earnedOn <= to);
}

export function grossInLastDays(payments: readonly Payment[], end: CalendarDate, days: number): readonly Payment[] {
  return grossBetween(payments, addDays(end, 1 - days), end);
}

export function total(payments: readonly Payment[]): bigint {
  const sum = payments.reduce((running, { amount }) => running + amount.minor, 0n);
  if (sum < 0n) {
    throw new InvalidInput('invalid-leave', 'The earnings counted add up to less than nothing: check the reversals against the payments.');
  }
  return sum;
}

export function roundedUp(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator - 1n) / denominator;
}
