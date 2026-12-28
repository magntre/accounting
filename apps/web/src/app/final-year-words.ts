import { formatDay } from '../../../../libs/web/src/format.ts';

export function finalWords(date: string, through: string | null | undefined): string {
  return date && through && date <= through ? `The year to ${formatDay(through, 0)} is marked final. Booking on this date changes its figures.` : '';
}
