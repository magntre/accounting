import type { Country } from '../countries/country.ts';
import type { TaxAmounts } from '../countries/tax.ts';
import type { Kind } from '../documents/items.ts';
import { formatAmount } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import type { SupplyInfo } from './parts.ts';

export type OpenDocument = {
  id: string;
  kind: Kind;
  number: string;
  currency: string;
  paid: bigint;
  lines: {
    taxRow: string | null;
    gross: bigint;
    tax: bigint;
    dueGross: bigint;
    dueTax: bigint;
    supplyInfo: SupplyInfo | 'unknown' | null;
  }[];
};

export type Due = { taxRow: string; net: bigint; tax: bigint; gross: bigint };

export type Allocation = {
  document: string;
  kind: Kind;
  number: string;
  amount: bigint;
  tax: bigint;
  dues: Due[];
  warnings: string[];
};

type Given = { currency: string; country: Country; registered: boolean };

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
  if (paying <= 0n || paying > outstanding) {
    const sign = kind === 'invoice' ? 1n : -1n;
    const most = formatAmount(sign * outstanding, currency);
    const message = `a part paying this ${kind} has ${kind === 'invoice' ? 'money in' : 'money out'}, at most ${most}`;
    return refused({ code: 'outstanding', message });
  }
  const taxed = lines.filter((line) => line.taxRow !== null);
  if (taxed.length && taxed.length !== lines.length) {
    return refused({ code: 'not-built', message: `paying a ${kind} with tax codes on some lines only is not built yet` });
  }
  const paid = { document: document.id, kind, number, amount: paying };
  if (!taxed.length) return { ...paid, tax: 0n, dues: [], warnings: [] };
  if (!registered && taxed.some((line) => line.tax)) {
    return refused({ code: 'not-registered', message: 'not registered for tax on this date, so no tax can fall due' });
  }
  const moved = country.tax.paidInPart(
    taxed.map(({ gross, tax, dueGross, dueTax }) => ({ currency, gross, tax, dueGross, dueTax })),
    { minor: document.paid + paying, currency },
  );
  if ('refused' in moved) return moved;
  const dues = moved.flatMap(({ net, tax, gross }: TaxAmounts, index) =>
    gross || tax ? [{ taxRow: taxed[index].taxRow!, net, tax, gross }] : [],
  );
  const unheld = kind === 'bill' && taxed.some((line) => line.tax && line.supplyInfo !== 'held');
  const warnings = unheld ? [`hold the supply information of bill ${number} before claiming its tax`] : [];
  return { ...paid, tax: dues.reduce((sum, due) => sum + due.tax, 0n), dues, warnings };
}
