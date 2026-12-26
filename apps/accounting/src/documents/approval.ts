import type { BillDraftFields, BillDraftLine } from '../../../../libs/api/src/routes.ts';
import type { TaxCode, TaxSettings } from '../countries/tax.ts';
import { asksSupplyInfo, type SupplyInfo } from '../bank/parts.ts';
import { billKey, entry, type Entry } from '../invoices/booking.ts';
import { formatAmount } from '../money.ts';
import { refused, refusedAll, type Refusal, type Refused } from '../refusal.ts';
import type { Account, Context, ItemLine } from './items.ts';

export type BillContext = Omit<Context, 'openingDate'> & { openingDate?: string; control: { payable: string; taxPending: string } };
export type BillLine = ItemLine & { description: string | null };
export type Bill = {
  party: string;
  number: string;
  date: string;
  dueDate: string | null;
  currency: string;
  lines: BillLine[];
  entry: Entry;
};

const typingLeeway = 1n;

const size = (value: bigint) => (value < 0n ? -value : value);

type Report = (column: keyof BillDraftLine, code: string, message: string) => void;

function judgeHeader({ supplier, number, date, dueDate, currency, lines }: BillDraftFields, context: BillContext): Refusal[] {
  const problems: Refusal[] = [];
  const bad = (column: string, code: string, message: string) => void problems.push({ code, column, message });
  if (!supplier?.trim()) bad('supplier', 'supplier', 'a bill names its supplier');
  if (!number?.trim()) bad('number', 'number', 'a bill has the number on the paper');
  if (!date) bad('date', 'date', 'a bill has a date');
  else if (context.openingDate && date <= context.openingDate) {
    bad('date', 'before_opening', `a bill is dated after the opening date ${context.openingDate}: an unpaid older one is an open item`);
  }
  if (date && dueDate && dueDate < date) bad('dueDate', 'due_date', 'a due date is not before the date');
  if (currency && currency !== context.currency) bad('currency', 'not-built', 'a bill in a foreign currency is not built yet');
  if (!lines.length) bad('lines', 'lines', 'a bill has at least one line');
  return problems;
}

type Judged = { account: Account; amount: bigint };

function judgeBasics(line: BillDraftLine, accounts: Map<string, Account>, bad: Report): Judged | undefined {
  const account = accounts.get(line.account ?? '');
  if (!account || account.bank || account.role) bad('account', 'account', 'the account is a known code, not of a bank account and without a role');
  const amount = BigInt(line.amount ?? 0);
  if (!amount) bad('amount', 'amount', 'a line has an amount that is not zero');
  return account && amount ? { account, amount } : undefined;
}

type Taxed = Pick<ItemLine, 'code' | 'direction' | 'net' | 'tax' | 'gross'>;

function judgeTax(line: BillDraftLine, gross: bigint, documentGross: bigint, date: string, context: BillContext, settings: TaxSettings | undefined, bad: Report): Taxed | undefined {
  const given = line.tax === null ? undefined : BigInt(line.tax);
  if (!settings) {
    if (!line.taxCode && !given) return { code: null, direction: null, net: gross, tax: 0n, gross };
    return void bad('taxCode', 'not-registered', 'not registered for tax on this date, so leave code and tax empty');
  }
  const found: TaxCode | undefined = context.country.tax.codes(settings).find(({ code }) => code === line.taxCode);
  if (!found || found.direction === 'sale') return void bad('taxCode', 'tax_code', 'a bill takes a tax code of a purchase or of neither side');
  const money = (minor: bigint) => ({ minor, currency: context.currency });
  const computed = context.country.tax.split(
    { code: found.code, reason: found.reasons[0], gross: money(gross), documentGross: money(documentGross), date },
    settings,
  );
  if ('refused' in computed) return void bad('taxCode', computed.refused[0].code, computed.refused[0].message);
  const tax = given ?? computed.tax;
  const leeway = computed.tax && computed.tax !== gross ? typingLeeway : 0n;
  const sameSign = !tax || tax > 0n === gross > 0n;
  if (!sameSign || size(tax) > size(gross) || size(tax - computed.tax) > leeway) {
    return void bad('tax', 'tax_amount', `this code takes a tax of ${formatAmount(computed.tax, context.currency)}`);
  }
  return { code: found.code, direction: found.direction, net: gross - tax, tax, gross };
}

export function bookBill(id: string, fields: BillDraftFields, supplyInfo: SupplyInfo | undefined, context: BillContext): Bill | Refused {
  const problems = judgeHeader(fields, context);
  const { date } = fields;
  if (!date || problems.length) return refusedAll(problems);
  const settings = context.settingsAt(date);
  if (settings && 'refused' in settings) return settings;
  const accounts = new Map(context.accounts.map((account) => [account.code, account]));
  const documentGross = fields.lines.reduce((sum, { amount }) => sum + BigInt(amount ?? 0), 0n);
  const lines: BillLine[] = [];
  for (const [index, line] of fields.lines.entries()) {
    const bad: Report = (column, code, message) => void problems.push({ code, row: index + 1, column, message });
    const basics = judgeBasics(line, accounts, bad);
    if (!basics) continue;
    const taxed = judgeTax(line, basics.amount, documentGross, date, context, settings, bad);
    if (!taxed) continue;
    const asked = taxed.direction !== null && asksSupplyInfo(taxed.direction, taxed.tax !== 0n);
    lines.push({ ...taxed, account: basics.account.id, supplyInfo: asked ? (supplyInfo ?? null) : null, description: line.description });
  }
  if (lines.some(({ direction, tax }) => direction === 'purchase' && tax !== 0n) && !supplyInfo) {
    problems.push({ code: 'supply_info', column: 'supplyInfo', message: 'a bill with tax says held or not_held: is its tax invoice held?' });
  }
  if (documentGross <= 0n) problems.push({ code: 'total', column: 'lines', message: 'a bill totals more than zero' });
  if (problems.length) return refused(...problems);
  const { payable, taxPending } = context.control;
  return {
    party: fields.supplier!.trim(),
    number: fields.number!.trim(),
    date,
    dueDate: fields.dueDate,
    currency: context.currency,
    lines,
    entry: entry(billKey(id), date, [
      ...lines.map(({ account, net }): [string, bigint] => [account, net]),
      [taxPending, documentGross - lines.reduce((sum, { net }) => sum + net, 0n)],
      [payable, -documentGross],
    ]),
  };
}
