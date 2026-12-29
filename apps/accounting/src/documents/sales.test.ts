import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { InvoiceDraftLine, InvoiceDraftFields } from '../../../../libs/api/src/routes.ts';
import { countries } from '../countries/countries.ts';
import { bookSale, readBuyer, type SaleContext, type Reach } from './sales.ts';
import type { Refused } from '../refusal.ts';

const context: SaleContext = {
  currency: 'NZD',
  openingDate: '2026-03-31',
  country: countries.find(({ code }) => code === 'NZ')!,
  accounts: [
    { id: 'fees', code: '200', role: 'sales', bank: false },
    { id: 'other', code: '260', role: null, bank: false },
    { id: 'bank', code: '100', role: null, bank: true },
    { id: 'owed', code: '610', role: 'receivable', bank: false },
  ],
  settingsAt: (day) =>
    day < '2026-05-01'
      ? undefined
      : { registered: true, basis: 'payments', filingMonths: 6, cycleEndMonth: 3, balanceMonth: 3, rounding: 'per_line' },
  control: { receivable: 'owed', taxPending: 'pending' },
};

const line = (given: Partial<InvoiceDraftLine> = {}): InvoiceDraftLine => ({
  description: 'Work',
  account: '200',
  amount: '10000',
  taxCode: 'standard_sale',
  tax: null,
  ...given,
});

const sale = (given: Partial<InvoiceDraftFields> = {}): InvoiceDraftFields => ({
  customer: ' Example Customer ',
  date: '2026-06-01',
  dueDate: '2026-06-15',
  currency: null,
  reference: null,
  note: null,
  lines: [line()],
  ...given,
});

const nobody = { has: false, sender: false, given: false };

const booked = (fields: InvoiceDraftFields, reach: Partial<Reach> = {}, given = context) => {
  const result = bookSale('d1', fields, { ...nobody, ...reach }, given);
  assert.ok(!('refused' in result));
  return result;
};

const problems = (fields: InvoiceDraftFields, given = context) => {
  const result = bookSale('d1', fields, nobody, given);
  assert.ok('refused' in result, JSON.stringify(fields));
  return result.refused.map(({ code, row, column }) => [code, row ?? 0, column]);
};

const posted = (fields: InvoiceDraftFields) => booked(fields).entry.lines.map(({ account, side, amount }) => `${side} ${account} ${amount}`);

test('an invoice books its total as owed, each line without GST as income and the GST as not due yet', () => {
  const both = sale({ lines: [line(), line({ account: '260' })] });
  assert.equal(booked(both).total, 20000n);
  assert.equal(booked(both).party, 'Example Customer');
  assert.equal(booked(both).entry.key, 'acc:inv/d1/1');
  assert.deepEqual(posted(both), ['debit owed 20000', 'credit fees 8696', 'credit other 8696', 'credit pending 2608']);
});

test('a zero-rated sale says why, and no other line may', () => {
  const zero = (given: Partial<InvoiceDraftLine> = {}) => line({ account: '260', taxCode: 'zero_sale', amount: '5000', ...given });
  assert.deepEqual(problems(sale({ lines: [line(), zero()] })), [['tax-reason', 2, 'taxCode']]);
  assert.deepEqual(problems(sale({ lines: [zero({ taxReason: 'because' })] })), [['tax-reason', 1, 'taxCode']]);
  assert.deepEqual(problems(sale({ lines: [line({ taxReason: 'exported_goods' })] })), [['tax-reason', 1, 'taxCode']]);
  const both = sale({ lines: [line(), zero({ taxReason: 'service_to_non_resident' })] });
  assert.deepEqual(booked(both).lines.map(({ reason, net, tax }) => [reason, net, tax]), [[undefined, 8696n, 1304n], ['service_to_non_resident', 5000n, 0n]]);
  assert.deepEqual(posted(both), ['debit owed 15000', 'credit fees 8696', 'credit other 5000', 'credit pending 1304']);
});

test('GST typed by hand is taken within a cent of the calculation, and a purchase code never', () => {
  assert.equal(booked(sale({ lines: [line({ tax: '1305' })] })).lines[0]!.tax, 1305n);
  assert.deepEqual(problems(sale({ lines: [line({ tax: '1306' })] })), [['tax_amount', 1, 'tax']]);
  assert.deepEqual(problems(sale({ lines: [line({ taxCode: 'standard_purchase' })] })), [['tax_code', 1, 'taxCode']]);
});

test('a business not registered for GST bills without it', () => {
  const unregistered = { ...context, settingsAt: () => undefined };
  assert.deepEqual(booked(sale({ lines: [line({ taxCode: null })] }), {}, unregistered).entry.lines.map(({ amount }) => amount), [10000n, 10000n]);
  assert.deepEqual(problems(sale(), unregistered), [['not-registered', 1, 'taxCode']]);
  assert.deepEqual(problems(sale({ lines: [line({ taxCode: null, taxReason: 'land' })] }), unregistered), [['not-registered', 1, 'taxCode']]);
});

test('over $1,000 a registered business needs an address or email of the customer', () => {
  const just = sale({ lines: [line({ amount: '100000' })] });
  const over = sale({ lines: [line({ amount: '100001' })] });
  assert.equal(booked(just).total, 100000n);
  assert.deepEqual(problems(over), [['buyer_contact', 0, 'customer']]);
  assert.equal(booked(over, { has: true }).total, 100001n);
  assert.deepEqual([booked(over, { given: true }).showsBuyerContact, booked(just, { given: true }).showsBuyerContact], [true, false]);
  const refusal = (reach: Partial<Reach>) => (bookSale('d1', over, { ...nobody, ...reach }, context) as Refused).refused.map(({ code, value }) => [code, value]);
  assert.deepEqual(refusal({ sender: true, given: true }), [['buyer_contact', 'from_sender']]);
  assert.deepEqual(refusal({}), [['buyer_contact', undefined]]);
  assert.equal(booked(over, { sender: true, has: true }).total, 100001n);
});

test('the address or email given at approval is checked as the settings and contacts check them', () => {
  const read = (email: string, addressLines: string[] = []) => readBuyer({ email, addressLines });
  assert.deepEqual(read(' a@b ', [' 1 High Street ', ' ', 'Town']), { email: 'a@b', addressLines: ['1 High Street', 'Town'] });
  assert.deepEqual(read(' ', ['', ' ']), undefined);
  const code = (result: ReturnType<typeof readBuyer>) => result && 'refused' in result && result.refused[0]!.code;
  assert.deepEqual(['nobody', 'a b@c', '@c', `${'a'.repeat(254)}@c`].map((email) => code(read(email))), Array(4).fill('email_form'));
  assert.equal(code(read('', Array(7).fill('line'))), 'address_lines');
  assert.equal(code(read('', ['a'.repeat(201)])), 'address_lines');
});

test('what the header lacks is named', () => {
  assert.deepEqual(problems(sale({ customer: '  ', date: null, lines: [] })), [['customer', 0, 'customer'], ['date', 0, 'date'], ['lines', 0, 'lines']]);
  assert.deepEqual(problems(sale({ date: '2026-03-31', dueDate: '2026-03-30' })), [['before_opening', 0, 'date'], ['due_date', 0, 'dueDate']]);
  assert.deepEqual(problems(sale({ currency: 'USD' })), [['no_rate', 0, 'currency']]);
  assert.deepEqual(problems(sale({ currency: 'EUR' })), [['no_rate', 0, 'currency']]);
  assert.deepEqual(problems(sale({ currency: 'XYZ' })), [['not-built', 0, 'currency']]);
  assert.deepEqual(problems(sale({ lines: [line({ amount: '-100', account: '100', taxCode: 'outside' })] })), [['account', 1, 'account'], ['total', 0, 'lines']]);
});

test('the day money was first received goes with an invoice in another currency, before its date', () => {
  const code = (given: Partial<InvoiceDraftFields>) => problems(sale({ moneyFrom: '2026-05-20', ...given }), inDollars);
  assert.equal(booked(sale({ currency: 'USD', moneyFrom: '2026-05-20', lines: [line({ amount: '11500' })] }), {}, inDollars).total, 11500n);
  assert.deepEqual(code({}), [['money_from', 0, 'moneyFrom']]);
  assert.deepEqual(code({ currency: 'USD', moneyFrom: '2026-06-01' }), [['money_from', 0, 'moneyFrom']]);
  assert.deepEqual(code({ currency: 'USD', moneyFrom: '2026-03-31' }), [['money_from', 0, 'moneyFrom']]);
  assert.deepEqual(problems(sale({ currency: 'EUR', moneyFrom: '2026-05-20' })), [['no_rate', 0, 'currency']]);
});

test('an invoice naming an account not in use is refused with that reason', () => {
  const accounts = context.accounts.map((account) => ({ ...account, stopped: account.code === '260' }));
  assert.deepEqual(problems(sale({ lines: [line({ account: '260' })] }), { ...context, accounts }), [['account_stopped', 1, 'account']]);
});

test('IR375 page 36, Brent: on the invoice basis an invoice of $115 is $15 of GST on its own date, paid or not', () => {
  const invoiced: SaleContext = {
    ...context,
    settingsAt: () => ({ registered: true, basis: 'invoice', filingMonths: 2, cycleEndMonth: 3, balanceMonth: 3, rounding: 'per_line' }),
    control: { receivable: 'owed', taxPending: 'pending', tax: 'gst' },
  };
  const result = bookSale('d1', sale({ date: '2026-10-26', dueDate: null, lines: [line({ amount: '11500' })] }), nobody, invoiced);
  assert.ok(!('refused' in result));
  assert.equal(result.taxDue, 'issued');
  assert.equal(result.date, '2026-10-26');
  assert.deepEqual(result.entry.lines, [
    { account: 'owed', side: 'debit', amount: 11500n },
    { account: 'fees', side: 'credit', amount: 10000n },
    { account: 'gst', side: 'credit', amount: 1500n },
  ]);
});

test('on the hybrid basis the GST of a typed invoice is due at issue', () => {
  const hybrid: SaleContext = {
    ...context,
    settingsAt: () => ({ registered: true, basis: 'hybrid', filingMonths: 2, cycleEndMonth: 3, balanceMonth: 3, rounding: 'per_line' }),
    control: { receivable: 'owed', taxPending: 'pending', tax: 'gst' },
  };
  const result = bookSale('d1', sale({ lines: [line({ amount: '11500' })] }), nobody, hybrid);
  assert.ok(!('refused' in result));
  assert.equal(result.taxDue, 'issued');
});

test('on the invoice basis a typed invoice is refused when no account holds GST', () => {
  const invoiced: SaleContext = {
    ...context,
    settingsAt: () => ({ registered: true, basis: 'invoice', filingMonths: 2, cycleEndMonth: 3, balanceMonth: 3, rounding: 'per_line' }),
    control: { receivable: 'owed', taxPending: 'pending' },
  };
  assert.deepEqual(problems(sale({ lines: [line({ amount: '11500' })] }), invoiced).map(([code]) => code), ['no_chart']);
});

const inDollars: SaleContext = {
  ...context,
  foreign: {
    currency: 'USD',
    rate: { currency: 'USD', date: '2026-06-01', quoted: '1.6549', quote: 'home_per_foreign', source: 'typed' },
    clearing: 'clearing',
    toHome: (minor) => (minor * 16549n + 5000n) / 10000n,
  },
};

test('an invoice in NZD has no second figure for the books', () => {
  assert.ok(!booked(sale({ lines: [line({ amount: '11500' })] })).inBooks);
});

test('an invoice in USD is owed in USD, and its income and GST are booked in NZD at the rate of its day', () => {
  const zero = line({ account: '260', amount: '3333', taxCode: 'zero_sale', taxReason: 'exported_goods' });
  const result = booked(sale({ currency: 'USD', lines: [line({ amount: '11500' }), zero] }), {}, inDollars);
  assert.deepEqual([result.currency, result.total, result.rate?.quoted], ['USD', 14833n, '1.6549']);
  assert.deepEqual(result.inBooks, { currency: 'NZD', total: 24547n, tax: 2482n });
  assert.deepEqual(result.lines.map(({ net, tax, home }) => [net, tax, home?.net, home?.tax]), [
    [10000n, 1500n, 16549n, 2482n],
    [3333n, 0n, 5516n, 0n],
  ]);
  assert.deepEqual(result.entry.lines.map(({ account, side, amount, currency = 'own' }) => `${side} ${account} ${amount} ${currency}`), [
    'debit owed 14833 own',
    'credit clearing 14833 own',
    'debit clearing 24547 NZD',
    'credit fees 16549 NZD',
    'credit other 5516 NZD',
    'credit pending 2482 NZD',
  ]);
});

test('the limits of a tax invoice and of the invoice basis are measured in NZD for an invoice in USD', () => {
  const usd = (amount: string) => sale({ currency: 'USD', lines: [line({ amount })] });
  assert.deepEqual(booked(usd('60426'), {}, inDollars).showsBuyerContact, false);
  assert.deepEqual(problems(usd('60427'), inDollars), [['buyer_contact', 0, 'customer']]);
  assert.equal(booked(usd('13595987'), { has: true }, inDollars).total, 13595987n);
  const above = bookSale('d1', usd('13596000'), { ...nobody, has: true }, inDollars) as Refused;
  assert.deepEqual(above.refused.map(({ code, column }) => [code, column]), [['not-built', 'taxCode']]);
});

test('an invoice whose value in NZD is out of range is refused', () => {
  const huge = { ...inDollars, foreign: { ...inDollars.foreign!, toHome: () => undefined } };
  assert.deepEqual(problems(sale({ currency: 'USD' }), huge), [['too_large', 0, 'lines']]);
});
