import { InvalidInput } from '../../../../libs/payroll-nz/src/run/invalid-input.ts';

export function minutesOf(hundredths: bigint): bigint {
  if (hundredths % 5n) throw new InvalidInput('invalid-amount', 'hours have to be whole minutes: enter them in steps of 0.05');
  return (hundredths * 60n) / 100n;
}
