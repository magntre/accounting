import type { Money } from '../../money.ts';
import { refused, type Refused } from '../../refusal.ts';
import type { PaidLine, SplitRefusal, TaxAmounts, TaxCode, TaxLine, TaxRules, TaxSettings } from '../tax.ts';
import { share } from './rounding.ts';

const zeroReasons = ['exported_goods', 'service_to_non_resident', 'going_concern', 'land'];

const codeList: readonly (Omit<TaxCode, 'taxed'> & { taxed: 'fraction' | 'all' | 'none' })[] = [
  { code: 'standard_sale', direction: 'sale', reasons: [], taxed: 'fraction' },
  { code: 'standard_purchase', direction: 'purchase', reasons: [], taxed: 'fraction' },
  { code: 'zero_sale', direction: 'sale', reasons: zeroReasons, taxed: 'none' },
  { code: 'zero_purchase', direction: 'purchase', reasons: [], taxed: 'none' },
  { code: 'exempt', direction: 'none', reasons: [], taxed: 'none' },
  { code: 'outside', direction: 'none', reasons: [], taxed: 'none' },
  { code: 'import_tax', direction: 'purchase', reasons: [], taxed: 'all' },
];

export const labels = {
  standard_sale: 'Sale with GST',
  standard_purchase: 'Purchase with GST',
  zero_sale: 'Zero-rated sale',
  zero_purchase: 'Zero-rated purchase',
  exempt: 'Exempt',
  outside: 'Outside GST',
  import_tax: 'GST on imported goods',
  exported_goods: 'Exported goods',
  service_to_non_resident: 'Service to a non-resident',
  going_concern: 'Sale of a going concern',
  land: 'Land',
};

const rates = [{ from: '2010-10-01', percent: 15n }];

const invoiceBasisAbove = 22_500_000n;

export function isStandardTax(net: bigint, tax: bigint): boolean {
  return size(tax * 100n - net * rates.at(-1)!.percent) <= 100n;
}

export function codes({ registered }: TaxSettings): readonly TaxCode[] {
  return registered ? codeList.map(({ code, direction, reasons, taxed }) => ({ code, direction, reasons, taxed: taxed !== 'none' })) : [];
}

export function directionOf(code: string): TaxCode['direction'] | undefined {
  if (code === 'bad_debt') return 'purchase';
  return code === 'input_adjustment' || code === 'bad_debt_recovered' ? 'sale' : codeList.find((candidate) => candidate.code === code)?.direction;
}

function no<Code extends string>(code: Code, message: string): Refused<Code> {
  return refused({ code, message });
}

function size(minor: bigint): bigint {
  return minor < 0n ? -minor : minor;
}

export function split({ code, reason, gross, documentGross, atHome, date }: TaxLine, settings: TaxSettings): TaxAmounts | Refused<SplitRefusal> {
  if (!settings.registered) return no('not-registered', 'Not registered for GST on this date, so no tax code applies.');
  if (code === 'reverse_charge') return no('not-built', 'The reverse charge is not built yet.');
  const found = codeList.find((candidate) => candidate.code === code);
  if (!found) return no('unknown-tax-code', 'Not a tax code.');
  if (found.reasons.length > 0 && !found.reasons.includes(reason ?? '')) {
    return no('tax-reason', `This tax code needs a reason: ${found.reasons.join(', ')}.`);
  }
  if (found.reasons.length === 0 && reason !== undefined) return no('tax-reason', 'This tax code takes no reason.');
  const valued = atHome ?? { gross, documentGross };
  if (gross.currency !== documentGross.currency || (found.direction === 'sale' && valued.gross.currency !== 'NZD')) {
    return no('not-built', 'Tax on a sale in a foreign currency is not built yet.');
  }
  const rate = rates.findLast(({ from }) => from <= date);
  if (!rate) return no('not-built', 'GST before 1 October 2010 is not built.');
  if (found.direction === 'sale' && [valued.gross, valued.documentGross].some((amount) => size(amount.minor) > invoiceBasisAbove)) {
    return no(
      'not-built',
      'A sale on a document over $225,000 may have to be taxed on the invoice basis, which is not built yet.',
    );
  }
  const tax = { all: gross.minor, none: 0n, fraction: share(gross.minor, rate.percent, 100n + rate.percent) }[found.taxed];
  return { currency: gross.currency, net: gross.minor - tax, tax, gross: gross.minor };
}

const holdsAstray = ({ gross, dueGross }: PaidLine) =>
  dueGross < (gross < 0n ? gross : 0n) || dueGross > (gross > 0n ? gross : 0n);

export const documentTaxDue: TaxRules['documentTaxDue'] = (basis, kind) =>
  basis === 'invoice' || (basis === 'hybrid' && kind === 'invoice') ? 'issued' : 'paid';

export function paidInPart(lines: readonly PaidLine[], { minor: paidToDate, currency }: Money): TaxAmounts[] | Refused {
  if (lines.some((line) => line.currency !== currency)) {
    return no('not-built', 'The amount paid and every line must be in one currency.');
  }
  const total = lines.reduce((sum, line) => sum + line.gross, 0n);
  if (total <= 0n) return no('not-built', 'Paying a document that does not total more than zero is not built yet.');
  const already = lines.reduce((sum, line) => sum + line.dueGross, 0n);
  if (paidToDate < already || paidToDate > total) {
    return no('paid', 'The amount paid must be between what already fell due and the total.');
  }
  const spread = lines.some(holdsAstray);
  const sharing = spread ? paidToDate : paidToDate - already;
  const whole = (spread ? total : total - already) || 1n;
  let upTo = 0n;
  return lines.map((line) => {
    const before = share(upTo, sharing, whole);
    upTo += spread ? line.gross : line.gross - line.dueGross;
    const gross = share(upTo, sharing, whole) - before - (spread ? line.dueGross : 0n);
    const due = line.gross === 0n ? 0n : share(line.tax, size(line.dueGross + gross), size(line.gross));
    const tax = due - line.dueTax;
    return { currency, net: gross - tax, tax, gross };
  });
}

export function refundedInPart(lines: readonly PaidLine[], { minor: paidToDate, currency }: Money): TaxAmounts[] | Refused {
  if (lines.some((line) => line.currency !== currency)) {
    return no('not-built', 'The amount paid and every line must be in one currency.');
  }
  const total = lines.reduce((sum, line) => sum + line.gross, 0n);
  const already = lines.reduce((sum, line) => sum + line.dueGross, 0n);
  if (paidToDate >= already || paidToDate < total) {
    return no('paid', 'A refund gives back no more than was paid above what the document still holds.');
  }
  const returning = already - paidToDate;
  const excess = already - total;
  let upTo = 0n;
  return lines.map((line) => {
    const before = share(upTo, returning, excess);
    upTo += line.gross - line.dueGross;
    const gross = share(upTo, returning, excess) - before;
    const tax = share(line.tax - line.dueTax, returning, excess);
    return { currency, net: gross - tax, tax, gross };
  });
}
