import { parseDate } from '../../run/dates.ts';
import type { DatedTable } from './dated.ts';

export type KiwisaverRules = {
  readonly defaultBasisPoints: bigint;
  readonly electableBasisPoints: readonly bigint[];
  readonly reducedBasisPoints: bigint;
  readonly employerBasisPoints: bigint;
  readonly employerFromAge: number;
  readonly employerBelowAge: number;
};

export type EsctBand = { readonly upToDollars: bigint | null; readonly rateBasisPoints: bigint };

export type EsctRules = { readonly bands: readonly EsctBand[]; readonly pastEmployeeBasisPoints: bigint };

const from = parseDate('2026-04-01');
const to = parseDate('2028-03-31');

export const kiwisaverRules: DatedTable<KiwisaverRules> = {
  missing: 'no-rules-for-date',
  rows: [
    {
      from,
      to,
      source: 'https://www.legislation.govt.nz/act/public/2006/0040/latest/whole.html',
      status: 'final',
      value: {
        defaultBasisPoints: 350n,
        electableBasisPoints: [350n, 400n, 600n, 800n, 1000n],
        reducedBasisPoints: 300n,
        employerBasisPoints: 350n,
        employerFromAge: 16,
        employerBelowAge: 65,
      },
    },
  ],
};

export const esctRules: DatedTable<EsctRules> = {
  missing: 'no-rules-for-date',
  rows: [
    {
      from,
      to,
      source: 'https://www.legislation.govt.nz/act/public/2007/0097/latest/whole.html',
      status: 'final',
      value: {
        bands: [
          { upToDollars: 18_720n, rateBasisPoints: 1050n },
          { upToDollars: 64_200n, rateBasisPoints: 1750n },
          { upToDollars: 93_720n, rateBasisPoints: 3000n },
          { upToDollars: 216_000n, rateBasisPoints: 3300n },
          { upToDollars: null, rateBasisPoints: 3900n },
        ],
        pastEmployeeBasisPoints: 3300n,
      },
    },
  ],
};
