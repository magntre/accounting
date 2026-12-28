import type { Moved } from '../../../../libs/api/src/routes.ts';
import { formatDay } from '../../../../libs/web/src/format.ts';

export const onDay = (bookOn?: string) => (bookOn ? `?bookOn=${encodeURIComponent(bookOn)}` : '');

export const isMoved = (value: { bookedOn?: unknown } | undefined) => value === undefined || typeof value?.bookedOn === 'string';

export const movedDay = (bookedOn: string) => formatDay(bookedOn, 0);

export function movedWords({ bookedOn, years, gst }: Moved, dated?: string): string[] {
  const first = `${movedDay(bookedOn)}, the first day that is open. Reports up to the day before stay as they are.`;
  const words = [dated ? `Dated ${movedDay(dated)}. The books are closed for that day, so it is booked on ${first}` : `The books are closed for the day it was booked, so the undo is booked on ${first}`];
  if (years) words.push(`It counts in the year to ${movedDay(years.counts)}, not in the year to ${movedDay(years.not)}.`);
  if (gst?.whenPaid) words.push(`GST: the return for the period ending ${movedDay(gst.periodEnd)} is recorded as filed and does not change; this GST counts when money is paid, not on this date.`);
  else if (gst?.filed) words.push(`GST: the return for the period ending ${movedDay(gst.periodEnd)} is recorded as filed. This is counted in a later return or needs an amendment, and the GST return page shows which.`);
  else if (gst) words.push(`GST: it counts in the return for the period ending ${movedDay(gst.periodEnd)}.`);
  return words;
}
