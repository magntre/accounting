import { parseDate, type CalendarDate } from '../../run/dates.ts';
import { InvalidInput } from '../../run/invalid-input.ts';
import { Refusal, type RefusalCode } from '../refusals.ts';

const mainCodes = ['M', 'ME'] as const;
const secondaryCodes = ['SB', 'S', 'SH', 'ST', 'SA'] as const;

export type TaxCode =
  | { readonly kind: 'main'; readonly code: (typeof mainCodes)[number]; readonly studentLoan: boolean }
  | { readonly kind: 'secondary'; readonly code: (typeof secondaryCodes)[number]; readonly studentLoan: boolean }
  | { readonly kind: 'no-notification' }
  | TailoredTaxCode;

export type TailoredTaxCode = {
  readonly kind: 'tailored';
  readonly from: CalendarDate;
  readonly to: CalendarDate;
  readonly rateBasisPoints: bigint;
  readonly studentLoan: { readonly rateBasisPoints: bigint; readonly aboveThreshold: boolean } | null;
};

export function tailoredTaxCode(certificate: Omit<TailoredTaxCode, 'kind'>): TailoredTaxCode {
  const tailored: TailoredTaxCode = { ...certificate, kind: 'tailored' };
  checkRates(tailored);
  return tailored;
}

export function checkRates({ from, to, rateBasisPoints, studentLoan }: TailoredTaxCode): void {
  const loanRate = studentLoan?.rateBasisPoints ?? 0n;
  parseDate(from);
  parseDate(to);
  if (from > to || rateBasisPoints < 0n || rateBasisPoints > 10_000n || loanRate < 0n || loanRate > 1200n) {
    throw new InvalidInput('invalid-tax-code', 'Not a certificate: check its dates, a tax rate up to 100% and a student loan rate up to 12%.');
  }
}

const notBuilt: Readonly<Record<string, RefusalCode>> = {
  CAE: 'tax-code-cae-edw-nsw',
  EDW: 'tax-code-cae-edw-nsw',
  NSW: 'tax-code-cae-edw-nsw',
  WT: 'schedular-payment',
  NRCT: 'schedular-payment',
};

export function parseTaxCode(text: string): TaxCode {
  if (text === 'ND') return { kind: 'no-notification' };
  if (text === 'STC') {
    throw new InvalidInput('invalid-tax-code', 'STC comes with a certificate: enter its rates and dates.');
  }
  const [code = '', loan, ...rest] = text.split(' ');
  const refused = Object.hasOwn(notBuilt, code) ? notBuilt[code] : undefined;
  if (refused) throw new Refusal(refused);
  if (rest.length === 0 && (loan === undefined || loan === 'SL')) {
    const studentLoan = loan === 'SL';
    const main = mainCodes.find((known) => known === code);
    if (main) return { kind: 'main', code: main, studentLoan };
    const secondary = secondaryCodes.find((known) => known === code);
    if (secondary) return { kind: 'secondary', code: secondary, studentLoan };
  }
  throw new InvalidInput('invalid-tax-code', 'Not a tax code: use the code from the IR330, such as M, ME SL or SH.');
}

export function taxCodeText(taxCode: TaxCode): string {
  if (taxCode.kind === 'no-notification') return 'ND';
  if (taxCode.kind === 'tailored') return 'STC';
  return taxCode.studentLoan ? `${taxCode.code} SL` : taxCode.code;
}
