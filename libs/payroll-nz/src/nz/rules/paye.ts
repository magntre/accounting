import { parseDate } from '../../run/dates.ts';
import type { DatedTable } from './dated.ts';

export type PayFrequency = 'weekly' | 'fortnightly' | 'four-weekly' | 'monthly';

export type TaxBand = {
  readonly upToDollars: bigint | null;
  readonly rateBasisPoints: bigint;
  readonly subtractCents: bigint;
};

export type PayeRules = {
  readonly bands: readonly TaxBand[];
  readonly levy: { readonly rateBasisPoints: bigint; readonly maximumEarningsDollars: bigint; readonly maximumCents: bigint };
  readonly independentEarnerCredit: {
    readonly fromDollars: bigint;
    readonly reducesAboveDollars: bigint;
    readonly belowDollars: bigint;
    readonly fullCents: bigint;
    readonly reductionBasisPoints: bigint;
  };
  readonly secondaryBasisPoints: Readonly<Record<'SB' | 'S' | 'SH' | 'ST' | 'SA', bigint>>;
  readonly secondaryFloorDollars: Readonly<Record<'SB' | 'S' | 'SH' | 'ST' | 'SA', bigint>>;
  readonly noNotificationBasisPoints: bigint;
  readonly extraPayPastLevyMaximum: 'no-levy-on-any-of-it' | 'levy-on-the-part-below';
  readonly studentLoan: {
    readonly rateBasisPoints: bigint;
    readonly thresholdCents: Readonly<Record<PayFrequency, bigint>>;
  };
};

const unchangedAcrossBothYears = {
  bands: [
    { upToDollars: 15_600n, rateBasisPoints: 1050n, subtractCents: 0n },
    { upToDollars: 53_500n, rateBasisPoints: 1750n, subtractCents: 109_200n },
    { upToDollars: 78_100n, rateBasisPoints: 3000n, subtractCents: 777_950n },
    { upToDollars: 180_000n, rateBasisPoints: 3300n, subtractCents: 1_012_250n },
    { upToDollars: null, rateBasisPoints: 3900n, subtractCents: 2_092_250n },
  ],
  independentEarnerCredit: {
    fromDollars: 24_000n,
    reducesAboveDollars: 66_000n,
    belowDollars: 70_000n,
    fullCents: 52_000n,
    reductionBasisPoints: 1300n,
  },
  secondaryBasisPoints: { SB: 1050n, S: 1750n, SH: 3000n, ST: 3300n, SA: 3900n },
  secondaryFloorDollars: { SB: 0n, S: 15_601n, SH: 53_501n, ST: 78_101n, SA: 180_001n },
  noNotificationBasisPoints: 4500n,
  studentLoan: {
    rateBasisPoints: 1200n,
    thresholdCents: { weekly: 46_400n, fortnightly: 92_800n, 'four-weekly': 185_600n, monthly: 201_066n },
  },
} as const;

export const payeRules: DatedTable<PayeRules> = {
  missing: 'no-rules-for-date',
  rows: [
    {
      from: parseDate('2026-04-01'),
      to: parseDate('2027-03-31'),
      source: 'https://www.ird.govt.nz/employing-staff/employers-guide---ir335',
      status: 'final',
      value: {
        ...unchangedAcrossBothYears,
        extraPayPastLevyMaximum: 'no-levy-on-any-of-it',
        levy: { rateBasisPoints: 175n, maximumEarningsDollars: 156_641n, maximumCents: 274_122n },
      },
    },
    {
      from: parseDate('2027-04-01'),
      to: parseDate('2028-03-31'),
      source:
        'https://www.ird.govt.nz/digital-service-providers/services-catalogue/returns-and-information/payday-filing/payroll-calculations-and-business-rules',
      status: 'draft',
      value: {
        ...unchangedAcrossBothYears,
        extraPayPastLevyMaximum: 'levy-on-the-part-below',
        levy: { rateBasisPoints: 183n, maximumEarningsDollars: 160_244n, maximumCents: 293_247n },
      },
    },
  ],
};
