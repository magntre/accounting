import type { Country } from '../countries/country.ts';
import type { Day, TaxAmounts } from '../countries/tax.ts';
import type { Kind } from '../documents/items.ts';
import { share } from '../fx/carried.ts';
import { formatAmount } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import type { SupplyInfo } from './parts.ts';
import { clamped } from '../tax/adjustment.ts';

export type OpenDocument = {
  id: string;
  kind: Kind;
  number: string;
  currency: string;
  supplied: Day;
  paid: bigint;
  released?: bigint;
  unsettledGst?: boolean;
  dueSinceIssue: boolean;
  lines: {
    taxRow: string | null;
    gross: bigint;
    tax: bigint;
    dueGross: bigint;
    dueTax: bigint;
    supplyInfo: SupplyInfo | 'unknown' | null;
    home?: { gross: bigint; tax: bigint; dueGross: bigint; dueTax: bigint };
  }[];
};

type Sums = { net: bigint; tax: bigint; gross: bigint };
export type Due = { taxRow: string; net: bigint; tax: bigint; gross: bigint; home?: Sums };

export type Allocation = {
  document: string;
  kind: Kind;
  number: string;
  amount: bigint;
  currency: string;
  released?: bigint;
  tax: bigint;
  dues: Due[];
  warnings: string[];
};

type Given = { currency: string; country: Country; registered: boolean };
type Line = OpenDocument['lines'][number];

const size = (value: bigint) => (value < 0n ? -value : value);

export const shareOf = (home: bigint, done: bigint, whole: bigint): bigint => (whole ? share(home, size(done), size(whole)) : 0n);

function releasedBy({ lines, paid, released = 0n }: OpenDocument, paying: bigint): bigint | undefined {
  const homes = lines.flatMap(({ home }) => (home ? [home.gross] : []));
  if (homes.length !== lines.length) return undefined;
  const gross = lines.reduce((sum, line) => sum + line.gross, 0n);
  const home = homes.reduce((sum, each) => sum + each, 0n);
  const outstanding = gross - paid;
  return outstanding < 0n ? -shareOf(released - home, paying, outstanding) : shareOf(home, paid + paying, gross) - released;
}

type Held = Record<'gross' | 'tax' | 'dueGross' | 'dueTax', bigint>;

export function ownSigned<Moved extends Sums>(lines: readonly Held[], moved: readonly Moved[]): readonly Moved[] {
  if (lines.every(({ gross, dueGross }, index) => dueGross + moved[index]!.gross === gross)) return moved;
  const kept = moved.map((each) => (each.tax * each.gross > 0n ? each : { ...each, net: each.gross, tax: 0n }));
  const own = lines.reduce((sum, { tax }) => sum + tax, 0n);
  const claimed = kept.reduce((sum, { tax }) => sum + tax, 0n);
  return own * claimed < 0n ? kept.map((each) => ({ ...each, net: each.gross, tax: 0n })) : kept;
}

export function dueAtHome({ gross, tax, dueGross, dueTax }: Held, home: Held, moved: TaxAmounts): Sums {
  const grossNow = shareOf(home.gross, dueGross + moved.gross, gross) - home.dueGross;
  const taxNow = shareOf(home.tax, dueTax + moved.tax, tax) - home.dueTax;
  return { net: grossNow - taxNow, tax: taxNow, gross: grossNow };
}

function refundAtHome({ gross, tax, dueGross, dueTax }: Held, home: Held, moved: TaxAmounts): Sums {
  const grossNow = -shareOf(home.dueGross - home.gross, moved.gross, dueGross - gross);
  const taxNow = -shareOf(home.dueTax - home.tax, moved.tax, dueTax - tax);
  return { net: grossNow - taxNow, tax: taxNow, gross: grossNow };
}

function withinLine(line: Line): Line {
  const { gross, dueGross, home } = line;
  const within = home && { ...home, dueGross: clamped(home.dueGross, home.gross) };
  return { ...line, dueGross: clamped(dueGross, gross), ...(within && { home: within }) };
}

export const openingGstRefusal = {
  code: 'opening_gst' as const,
  message: 'the GST of the unpaid invoices and bills at the start is not settled: settle it on Opening balances, or with open-items gst',
};

export function judgeAllocation(
  amount: bigint,
  document: OpenDocument,
  { currency, country, registered }: Given,
): Allocation | Refused {
  const { kind, number, lines } = document;
  const paying = kind === 'invoice' ? amount : -amount;
  const outstanding = lines.reduce((sum, line) => sum + line.gross, 0n) - document.paid;
  if (document.currency !== currency) {
    return refused({ code: 'not-built', message: `the ${kind} is in another currency than the line` });
  }
  if (!outstanding) return refused({ code: 'paid_already', message: `the ${kind} is paid already` });
  const refund = outstanding < 0n;
  if (refund ? paying >= 0n || paying < outstanding : paying <= 0n || paying > outstanding) {
    const towards = (kind === 'invoice' ? 1n : -1n) * outstanding;
    const most = formatAmount(towards, currency);
    const does = refund ? 'refunding' : 'paying';
    const message = `a part ${does} this ${kind} has ${towards > 0n ? 'money in' : 'money out'}, at most ${most}`;
    return refused({ code: 'outstanding', message });
  }
  const held = kind === 'bill' && !refund ? lines.map(withinLine) : lines;
  const taxed = held.filter((line) => line.taxRow !== null);
  if (taxed.length && taxed.length !== lines.length) {
    return refused({ code: 'not-built', message: `paying a ${kind} with tax codes on some lines only is not built yet` });
  }
  const released = releasedBy(document, paying);
  const paid = { document: document.id, kind, number, amount: paying, currency, released };
  if (document.unsettledGst) return refused(openingGstRefusal);
  const unheld = kind === 'bill' && taxed.some((line) => line.tax && line.supplyInfo !== 'held');
  const warnings = unheld ? [`the GST of bill ${number} is not claimed until you have its tax invoice`] : [];
  if (document.dueSinceIssue || !taxed.length) return { ...paid, tax: 0n, dues: [], warnings };
  if (!registered && taxed.some((line) => line.tax || line.dueTax)) {
    return refused({ code: 'not-registered', message: 'not registered for tax on this date, so no tax can fall due' });
  }
  const moved = country.tax[refund ? 'refundedInPart' : 'paidInPart'](
    taxed.map(({ gross, tax, dueGross, dueTax }) => ({ currency, gross, tax, dueGross, dueTax })),
    { minor: document.paid + paying, currency },
  );
  if ('refused' in moved) return moved;
  const fallsDue = kind === 'bill' && refund ? [] : refund ? moved : ownSigned(taxed, moved);
  const atHome = fallsDue.map((amounts, index) => {
    const line = taxed[index];
    return line.home && (refund ? refundAtHome : dueAtHome)(line, line.home, amounts);
  });
  const homes = refund || !atHome.every((home) => home !== undefined) ? atHome : ownSigned(taxed.map((line) => line.home!), atHome);
  const dues = fallsDue.flatMap((amounts: TaxAmounts, index): Due[] => {
    const line = taxed[index];
    const home = homes[index];
    const { net, tax, gross } = amounts;
    return gross || tax || home?.gross || home?.tax ? [{ taxRow: line.taxRow!, net, tax, gross, home }] : [];
  });
  return { ...paid, tax: dues.reduce((sum, due) => sum + (due.home ?? due).tax, 0n), dues, warnings };
}
