import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import type { TaxReturnItem } from '../../../../../libs/api/src/routes.ts';
import type { ApiError } from '../api.ts';
import { boxes } from '../tax/nz-boxes.ts';
import { counted, entryOf, inBox, returnProblem, unboxedTitle, type Entry } from '../tax/return-view.ts';
import type { GstComparison, TaxPeriod } from './compare-api.ts';

const thousands = /^-?[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/;
const plain = (amount: string) => (thousands.test(amount) ? amount.replaceAll(',', '') : amount);

export const typedBoxes = (typed: ReadonlyMap<string, string>) =>
  [...typed]
    .map(([box, amount]) => [box, plain(amount.trim().replace(/^(-?)\$\s*/, '$1'))])
    .filter(([, amount]) => amount)
    .map(([box, amount]) => `${box}=${amount}`)
    .join(',');

export const periodLabel = ({ start, end }: TaxPeriod) => `${formatDay(start, 0)} to ${formatDay(end, 0)}`;

export const firstEnded = (periods: readonly TaxPeriod[], today: string) => (periods.find(({ end }) => end < today) ?? periods[0])?.end ?? '';

export function gstProblem(error: ApiError): string {
  if (error.details.some(({ code }) => code === 'bad_boxes'))
    return 'Nothing was compared. Give boxes 5, 11 and 15 at least, each an amount such as 11500.00, with a minus for a refund in box 15.';
  return returnProblem(error);
}

export function gstView({ period, currency, decimals, differences, items, leftOut, unclaimed, unfiled, uncoded, waiting }: GstComparison) {
  const figure = (minor: bigint) => formatFigure(String(minor), decimals);
  const entry = (item: TaxReturnItem): Entry => {
    const shown = entryOf(item, decimals);
    return { ...shown, kind: `${shown.kind}, GST ${formatFigure(item.tax.amount, decimals)}` };
  };
  const rows = (small: boolean) =>
    differences
      .filter((difference) => difference.small === small)
      .map(({ box, theirs, ours }) => ({
        box: [box, boxes.find(({ number }) => number === box)?.label].filter(Boolean).join(' '),
        theirs: figure(BigInt(theirs)),
        ours: figure(BigInt(ours)),
        difference: figure(BigInt(ours) - BigInt(theirs)),
      }));
  const end = formatDay(period.end, 0);
  const explaining = differences.some(({ small }) => !small) ? items : [];
  return {
    title: `${periodLabel(period)}, ${currency}`,
    agrees: !differences.length,
    differences: rows(false),
    small: rows(true),
    lists: [
      { title: 'Entries in our boxes', entries: explaining.filter(inBox).map(entry) },
      { title: unboxedTitle, entries: explaining.filter((item) => !inBox(item)).map(entry) },
      { title: `${counted(leftOut.length, 'entry', 'entries')} a preview leaves to you, not in our boxes`, entries: leftOut.map(entry) },
      { title: `${counted(unclaimed.length, 'purchase', 'purchases')} without a tax invoice, GST not claimed`, entries: unclaimed.map(entry) },
    ].filter(({ entries }) => entries.length),
    notes: [
      unfiled && `${counted(unfiled, 'entry', 'entries')} from earlier periods not recorded as filed, not in our boxes.`,
      uncoded && `${counted(uncoded, 'bank line', 'bank lines')} up to ${end} not coded, so not in our boxes.`,
      waiting && `Bookings not in the ledger yet: ${waiting}.`,
    ].filter((note): note is string => Boolean(note)),
  };
}
