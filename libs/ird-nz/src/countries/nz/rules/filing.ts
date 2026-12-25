import { parseDate, type CalendarDate } from '../../../../../nz-values/src/dates.ts';
import { InvalidInput } from '../../../../../nz-values/src/invalid-input.ts';

const fileLayouts = [
  {
    from: parseDate('2027-04-01'),
    to: parseDate('2028-03-31'),
    source:
      'https://www.ird.govt.nz/digital-service-providers/services-catalogue/returns-and-information/payday-filing/payday-filing-through-file-upload-services',
    formVersion: '0001',
  },
];

export function formVersionOn(date: CalendarDate): string {
  const layout = fileLayouts.find(({ from, to }) => from <= date && date <= to);
  if (!layout) {
    throw new InvalidInput('no-file-layout-for-date', 'No file layout is held for this date: file it in myIR.');
  }
  return layout.formVersion;
}
