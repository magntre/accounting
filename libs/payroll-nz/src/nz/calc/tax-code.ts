import { InvalidInput } from '../../run/invalid-input.ts';
import { Refusal, type RefusalCode } from '../refusals.ts';

const mainCodes = ['M', 'ME'] as const;
const secondaryCodes = ['SB', 'S', 'SH', 'ST', 'SA'] as const;

export type TaxCode =
  | { readonly kind: 'main'; readonly code: (typeof mainCodes)[number]; readonly studentLoan: boolean }
  | { readonly kind: 'secondary'; readonly code: (typeof secondaryCodes)[number]; readonly studentLoan: boolean }
  | { readonly kind: 'no-notification' };

const notBuilt: Readonly<Record<string, RefusalCode>> = {
  CAE: 'tax-code-cae-edw-nsw',
  EDW: 'tax-code-cae-edw-nsw',
  NSW: 'tax-code-cae-edw-nsw',
  WT: 'schedular-payment',
  NRCT: 'schedular-payment',
  STC: 'tailored-tax-code',
};

export function parseTaxCode(text: string): TaxCode {
  if (text === 'ND') return { kind: 'no-notification' };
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
