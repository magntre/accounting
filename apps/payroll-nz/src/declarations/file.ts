import { InvalidInput } from '../../../../libs/payroll-nz/src/run/invalid-input.ts';
import { parseNzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import type { CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { Membership } from '../../../../libs/payroll-nz/src/nz/calc/kiwisaver.ts';
import { parseTaxCode, taxCodeText } from '../../../../libs/payroll-nz/src/nz/calc/tax-code.ts';
import { Refusal } from '../../../../libs/payroll-nz/src/nz/refusals.ts';
import { ruleOn } from '../../../../libs/payroll-nz/src/nz/rules/dated.ts';
import { kiwisaverRules } from '../../../../libs/payroll-nz/src/nz/rules/kiwisaver.ts';
import { dateOf, none, readLines, textOf, type Line } from '../records/cells.ts';

export const declarationColumns = [
  'employee',
  'dated',
  'received',
  'tax_code',
  'kiwisaver',
  'kiwisaver_rate',
  'esct_amount',
] as const;

type Column = (typeof declarationColumns)[number];

const memberships: readonly Membership[] = ['member', 'to-be-enrolled', 'not-a-member'];
const mostEsctCents = 999_999_999n;

export type Declaration = {
  readonly row: number;
  readonly employee: string;
  readonly dated: CalendarDate;
  readonly received: CalendarDate;
  readonly taxCode: string;
  readonly kiwisaver: Membership;
  readonly rate: string | null;
  readonly esctCents: bigint | null;
};

export function percent(basisPoints: bigint): string {
  const hundredths = String(basisPoints % 100n).padStart(2, '0').replace(/0+$/, '');
  return hundredths ? `${basisPoints / 100n}.${hundredths}` : `${basisPoints / 100n}`;
}

function taxCodeOf({ cell, bad }: Line<Column>): string | undefined {
  const text = cell('tax_code');
  if (text === 'STC') {
    bad('tax_code', 'is a tailored code with a certificate, which is not taken yet');
    return undefined;
  }
  try {
    return taxCodeText(parseTaxCode(text));
  } catch (error) {
    if (!(error instanceof InvalidInput) && !(error instanceof Refusal)) throw error;
    bad('tax_code', error.message);
    return undefined;
  }
}

export function electableRates(today: CalendarDate): readonly string[] {
  const elected = ruleOn(kiwisaverRules, today).value.electableBasisPoints.map(percent);
  return ['default', 'reduced', 'nothing', ...elected];
}

function rateOf(line: Line<Column>, kiwisaver: Membership): string | null {
  if (kiwisaver !== 'not-a-member') return textOf(line, 'kiwisaver_rate', 10);
  if (line.cell('kiwisaver_rate') !== none) line.bad('kiwisaver_rate', `is ${none} for someone who is not a member`);
  return null;
}

function esctOf({ cell, bad }: Line<Column>, kiwisaver: Membership): bigint | null | undefined {
  const text = cell('esct_amount');
  if (kiwisaver === 'not-a-member') {
    if (text !== none) bad('esct_amount', `is ${none} for someone who is not a member`);
    return null;
  }
  try {
    const { minor } = parseNzd(text);
    if (minor <= mostEsctCents) return minor;
    bad('esct_amount', 'is at most 9999999.99');
  } catch (error) {
    if (!(error instanceof InvalidInput)) throw error;
    bad('esct_amount', error.message);
  }
  return undefined;
}

export function readDeclarations(
  text: string,
  today: CalendarDate,
): { values: readonly Declaration[] } | { refused: readonly string[] } {
  return readLines(text, declarationColumns, 'declarations', (line): Declaration | undefined => {
    const { row, cell, bad } = line;
    const employee = textOf(line, 'employee', 20);
    const dated = dateOf(line, 'dated');
    const received = dateOf(line, 'received');
    const taxCode = taxCodeOf(line);
    const kiwisaver = memberships.find((known) => known === cell('kiwisaver'));
    if (!kiwisaver) {
      bad('kiwisaver', `is one of ${memberships.join(', ')}`);
      return undefined;
    }
    const rate = rateOf(line, kiwisaver);
    const esctCents = esctOf(line, kiwisaver);
    if (dated === undefined || received === undefined || taxCode === undefined || esctCents === undefined) return undefined;
    if (received > today) bad('received', 'is after today');
    if (dated > received) bad('dated', 'is on or before the day received');
    return { row, employee, dated, received, taxCode, kiwisaver, rate, esctCents };
  });
}
