import { parseDate } from '../../run/dates.ts';
import type { DatedTable } from './dated.ts';

export const employmentInformationLayouts: DatedTable<{ readonly formVersion: string }> = {
  missing: 'no-file-layout-for-date',
  rows: [
    {
      from: parseDate('2027-04-01'),
      to: parseDate('2028-03-31'),
      source:
        'https://www.ird.govt.nz/digital-service-providers/services-catalogue/returns-and-information/payday-filing/payday-filing-through-file-upload-services',
      status: 'final',
      value: { formVersion: '0001' },
    },
  ],
};
