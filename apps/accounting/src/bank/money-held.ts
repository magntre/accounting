import type { Country } from '../countries/country.ts';
import type { Dated } from '../tax/settings.ts';
import type { Refusal } from '../refusal.ts';

export const heldRole = 'money_held';

export type HeldKind = 'deposit' | 'money';
export type Held = { position: number; kind: HeldKind; amount: bigint; home: bigint; currency: string };

type Asked = { held?: string; tax?: string };
type Books = { amount: bigint; country: Country; settings?: Dated };
type Wrong = Refusal & { column: string };
export type Judged = { kind: HeldKind; tax?: string } | { wrong: Wrong };

const problem = (column: string, code: string, message: string): Judged => ({ wrong: { column, code, message } });

const answers =
  'say what this money is: held is deposit (a deposit on a sale you have agreed), ' +
  'money (paid too much, by mistake, or nothing agreed yet) or voucher (a voucher or prepaid right to buy, not built yet)';

export function judgeHeld({ held, tax }: Asked, { amount, country, settings }: Books): Judged {
  if (held === 'voucher') return problem('held', 'not-built', 'a voucher or a prepaid right to buy is not built yet');
  if (held !== 'deposit' && held !== 'money') return problem('held', 'held_kind', answers);
  if (amount < 0n) {
    return problem('from', 'bad_parts', 'to give money held back, say which money it is with from and fromPart, and leave held out');
  }
  if (held === 'money') {
    if (tax !== undefined && tax !== 'outside') {
      return problem('tax', 'tax_code', 'money held with nothing agreed is not a sale yet, so it takes no GST code');
    }
    return { kind: held, tax: settings && 'outside' };
  }
  if (!settings) return { kind: held, tax };
  const code = country.tax.codes(settings).find(({ code }) => code === tax);
  if (!code || code.direction === 'purchase') return problem('tax', 'tax_code', 'give the GST code of the sale this is a deposit on');
  if (code.direction === 'sale' && country.tax.documentTaxDue(settings.basis, 'invoice') === 'issued') {
    return problem('held', 'not-built', 'on your GST basis the whole sale counts when a deposit arrives: make the invoice first');
  }
  return { kind: held, tax };
}
