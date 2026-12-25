import { parseDate } from '../../run/dates.ts';
import type { DatedTable } from './dated.ts';

export type LeaveQuestion = 'E1' | 'E2' | 'E5';

export type LeaveRules = {
  readonly ordinaryPayDivisor: bigint;
  readonly ordinaryPayWindowDays: number;
  readonly averagePayDivisor: bigint;
  readonly dailyPayWindowDays: number;
  readonly unsettled: Readonly<Record<LeaveQuestion, string>>;
};

export const leaveRules: DatedTable<LeaveRules> = {
  missing: 'employment-leave-act-2026',
  rows: [
    {
      from: parseDate('2004-04-01'),
      to: parseDate('2028-08-05'),
      source: 'https://www.legislation.govt.nz/act/public/2003/0129/latest/whole.html',
      status: 'final',
      value: {
        ordinaryPayDivisor: 4n,
        ordinaryPayWindowDays: 28,
        averagePayDivisor: 52n,
        dailyPayWindowDays: 364,
        unsettled: {
          E1: 'The Act does not settle ordinary weekly pay for a pay period longer than 4 weeks. The whole period was divided by 4, as section 8(2) reads.',
          E2: 'The Act does not settle how a part day counts in average daily pay. It was counted as one day.',
          E5: 'The Act does not settle the divisor after unpaid leave that was not agreed to count. It was left at 52.',
        },
      },
    },
  ],
};

export type PaidLeaveRules = {
  readonly qualifyingMonths: number;
  readonly sick: { readonly daysAYear: bigint; readonly mostCarriedOver: bigint };
  readonly familyViolence: { readonly daysAYear: bigint; readonly mostCarriedOver: bigint };
  readonly bereavementDays: { readonly listedInTheAct: bigint; readonly acceptedByTheEmployer: bigint };
};

export const paidLeaveRules: DatedTable<PaidLeaveRules> = {
  missing: 'no-rules-for-date',
  rows: [
    {
      from: parseDate('2021-07-24'),
      to: parseDate('2028-08-05'),
      source: 'https://www.legislation.govt.nz/act/public/2003/0129/latest/whole.html',
      status: 'final',
      value: {
        qualifyingMonths: 6,
        sick: { daysAYear: 10n, mostCarriedOver: 10n },
        familyViolence: { daysAYear: 10n, mostCarriedOver: 0n },
        bereavementDays: { listedInTheAct: 3n, acceptedByTheEmployer: 1n },
      },
    },
  ],
};
