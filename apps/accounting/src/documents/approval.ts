import { accountCode } from '../books/not-in-use.ts';
import type { BillApprovalRefusal, BillDraftFields, BillDraftLine, InvoiceDraftLine } from '../../../../libs/api/src/routes.ts';
import type { TaxCode, TaxSettings } from '../countries/tax.ts';
import { asksSupplyInfo, type SupplyInfo } from '../bank/parts.ts';
import type { Stored } from '../fx/guard.ts';
import { atHome, billKey, entry, type Amounts, type Entry } from '../invoices/booking.ts';
import { foreignCurrencies, formatAmount } from '../money.ts';
import { refused, refusedAll, type Refusal, type Refused } from '../refusal.ts';
import { documentLineProblem, type Account, type Context, type ItemLine } from './items.ts';
import { noRole } from '../tax/missing-role.ts';

export type BillContext = Omit<Context, 'openingDate'> & { openingDate?: string; control: { payable: string; taxPending?: string; tax?: string };
  foreign?: ForeignBill;
};
export type ForeignBill = {
  currency: string;
  rate: Stored;
  toHome: (minor: bigint) => bigint | undefined;
  clearing: string;
};
export type BillLine = ItemLine & { description: string | null; reason?: string; home?: Amounts };
export type Bill = {
  party: string;
  number: string;
  date: string;
  dueDate: string | null;
  currency: string;
  lines: BillLine[];
  rate?: Stored;
  entry: Entry;
  taxDue: 'issued' | 'paid';
};

export type Stop = Refusal & { code: BillApprovalRefusal };

const typingLeeway = 1n;

const size = (value: bigint) => (value < 0n ? -value : value);

export type Report = (column: keyof BillDraftLine, code: BillApprovalRefusal, message: string) => void;

function judgeHeader({ supplier, date, dueDate, currency, lines }: BillDraftFields, context: BillContext): Stop[] {
  const problems: Stop[] = [];
  const bad = (column: string, code: BillApprovalRefusal, message: string, value?: string) =>
    void problems.push({ code, column, message, ...(value && { value }) });
  if (!supplier?.trim()) bad('supplier', 'supplier', 'a bill names its supplier');
  if (!date) bad('date', 'date', 'a bill has a date');
  else if (context.openingDate && date <= context.openingDate) {
    bad('date', 'before_opening', `a bill is dated after the opening date ${context.openingDate}: an unpaid older one is an open item`);
  }
  if (date && dueDate && dueDate < date) bad('dueDate', 'due_date', 'a due date is not before the date');
  if (currency && currency !== context.currency && currency !== context.foreign?.currency) {
    if (!foreignCurrencies.includes(currency)) bad('currency', 'not-built', 'a bill in this currency is not built');
    else if (date) bad('currency', 'no_rate', `there is no exchange rate for ${currency} on ${date}`, currency);
  }
  if (!lines.length) bad('lines', 'lines', 'a bill has at least one line');
  return problems;
}

type Judged = { account: Account; amount: bigint };

export function judgeBasics(line: BillDraftLine, accounts: Map<string, Account>, bad: Report): Judged | undefined {
  const account = accounts.get(line.account ?? '');
  const unfit = documentLineProblem(account);
  if (unfit) bad('account', accountCode(unfit), unfit);
  const amount = BigInt(line.amount ?? 0);
  if (!amount) bad('amount', 'amount', 'a line has an amount that is not zero');
  return account && amount ? { account, amount } : undefined;
}

type Taxed = Pick<ItemLine, 'code' | 'direction' | 'net' | 'tax' | 'gross'>;

type Taxing = Pick<BillContext, 'country' | 'currency' | 'foreign'>;

export function judgeTax(side: 'sale' | 'purchase', line: InvoiceDraftLine, gross: bigint, documentGross: bigint, date: string, context: Taxing, settings: TaxSettings | undefined, bad: Report): Taxed | undefined {
  const given = line.tax === null ? undefined : BigInt(line.tax);
  if (!settings) {
    if (!line.taxCode && !given && !line.taxReason) return { code: null, direction: null, net: gross, tax: 0n, gross };
    return void bad('taxCode', 'not-registered', 'not registered for tax on this date, so leave code, reason and tax empty');
  }
  const found: TaxCode | undefined = context.country.tax.codes(settings).find(({ code }) => code === line.taxCode);
  if (!found || (found.direction !== side && found.direction !== 'none')) {
    const document = side === 'sale' ? 'an invoice takes a tax code of a sale' : 'a bill takes a tax code of a purchase';
    return void bad('taxCode', 'tax_code', `${document} or of neither side`);
  }
  const currency = context.foreign?.currency ?? context.currency;
  const money = (minor: bigint) => ({ minor, currency });
  const inHome = (minor: bigint) => {
    const home = side === 'sale' ? context.foreign?.toHome(minor) : undefined;
    return home === undefined ? undefined : { minor: home, currency: context.currency };
  };
  const [homeGross, homeDocument] = [inHome(gross), inHome(documentGross)];
  const atHome = homeGross && homeDocument && { gross: homeGross, documentGross: homeDocument };
  const computed = context.country.tax.split(
    { code: found.code, reason: side === 'purchase' ? found.reasons[0] : line.taxReason, gross: money(gross), documentGross: money(documentGross), atHome, date },
    settings,
  );
  if ('refused' in computed) return void bad('taxCode', computed.refused[0].code, computed.refused[0].message);
  const tax = given ?? computed.tax;
  const leeway = computed.tax && computed.tax !== gross ? typingLeeway : 0n;
  const sameSign = !tax || tax > 0n === gross > 0n;
  if (!sameSign || size(tax) > size(gross) || size(tax - computed.tax) > leeway) {
    return void bad('tax', 'tax_amount', `this code takes a tax of ${formatAmount(computed.tax, currency)}`);
  }
  return { code: found.code, direction: found.direction, net: gross - tax, tax, gross };
}

export function gstOf(
  kind: 'bill' | 'invoice',
  settings: TaxSettings | undefined,
  { country, control }: { country: BillContext['country']; control: { taxPending?: string; tax?: string } },
): { account: string; taxDue: Bill['taxDue'] } | Refused<BillApprovalRefusal> {
  const taxDue = settings ? country.tax.documentTaxDue(settings.basis, kind) : 'paid';
  const account = taxDue === 'issued' ? control.tax : control.taxPending;
  if (!account) return refused<BillApprovalRefusal>({ ...noRole('tax'), code: 'no_chart' });
  return { account, taxDue };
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
    const taxed = judgeTax('purchase', line, basics.amount, documentGross, date, context, settings, bad);
    if (!taxed) continue;
    const asked = taxed.direction !== null && asksSupplyInfo(taxed.direction, taxed.tax !== 0n);
    lines.push({ ...taxed, account: basics.account.id, supplyInfo: asked ? (supplyInfo ?? null) : null, description: line.description });
  }
  if (lines.some(({ direction, tax }) => direction === 'purchase' && tax !== 0n) && !supplyInfo) {
    problems.push({ code: 'supply_info', column: 'supplyInfo', message: 'a bill with tax says held or not_held: is its tax invoice held?' });
  }
  if (documentGross <= 0n) problems.push({ code: 'total', column: 'lines', message: 'a bill totals more than zero' });
  if (problems.length) return refused(...problems);
  const gst = gstOf('bill', settings, context);
  if ('refused' in gst) return gst;
  const { payable } = context.control;
  const { foreign } = context;
  const home = foreign && atHome(lines, foreign.toHome);
  if (foreign && !home) return refused<BillApprovalRefusal>({ code: 'too_large', column: 'lines', message: 'the home value of the bill is too large' });
  const booked = home ? lines.map((line, index) => ({ ...line, home: home[index]! })) : lines;
  const costs = booked.map(({ account, net, home }): [string, bigint, string?] => [account, (home ?? { net }).net, foreign && context.currency]);
  const costed = costs.reduce((sum, [, net]) => sum + net, 0n);
  const homeGross = home ? home.reduce((sum, { gross }) => sum + gross, 0n) : documentGross;
  const paired: [string, bigint, string?][] = foreign
    ? [
        [foreign.clearing, documentGross],
        [foreign.clearing, -homeGross, context.currency],
      ]
    : [];
  return {
    party: fields.supplier!.trim(),
    number: fields.number?.trim() ?? '',
    date,
    dueDate: fields.dueDate,
    currency: foreign?.currency ?? context.currency,
    lines: booked,
    rate: foreign?.rate,
    taxDue: gst.taxDue,
    entry: entry(billKey(id), date, [
      ...costs,
      [gst.account, homeGross - costed, foreign && context.currency],
      [payable, -documentGross],
      ...paired,
    ]),
  };
}
