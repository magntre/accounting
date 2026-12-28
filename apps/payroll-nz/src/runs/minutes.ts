import { InvalidInput } from '../../../../libs/payroll-nz/src/run/invalid-input.ts';

export function minutesOf(seconds: bigint): bigint {
  if (seconds % 60n) throw new InvalidInput('invalid-amount', 'hours have to be whole minutes: correct the hours that are not');
  return seconds / 60n;
}
