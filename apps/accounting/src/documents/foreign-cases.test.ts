import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { InvoiceDraftFields } from '../../../../libs/api/src/routes.ts';
import type { OpenDocument } from '../bank/allocation.ts';
import { judgeCoding, type Account, type Part } from '../bank/parts.ts';
import { countries } from '../countries/countries.ts';
import { newZealand } from '../countries/nz/index.ts';
import { paidInPart } from '../countries/nz/tax.ts';
import { toHome } from '../fx/rate.ts';
import { judgeBadDebt } from './bad-debt.ts';
import { adjustedAtHome, judgeCredit, type Creditable } from './credits.ts';
import { bookSale, type SaleContext } from './sales.ts';

const atRate = (quoted: string) => (minor: bigint) =>
  toHome({ minor, currency: 'USD' }, { currency: 'USD', date: '2026-06-01', quoted, quote: 'home_per_foreign' }, 'NZD')!.minor;

const selling = (quoted: string): SaleContext => ({
  currency: 'NZD',
  openingDate: '2026-03-31',
  country: countries.find(({ code }) => code === 'NZ')!,
  accounts: [
    { id: 'sales', code: '200', role: 'sales', bank: false },
    { id: 'owed', code: '610', role: 'receivable', bank: false },
  ],
  settingsAt: () => ({ registered: true, basis: 'payments', filingMonths: 6, cycleEndMonth: 3, balanceMonth: 3, rounding: 'per_line' }),
  control: { receivable: 'owed', taxPending: 'pending' },
  foreign: {
    currency: 'USD',
    rate: { currency: 'USD', date: '2026-06-01', quoted, quote: 'home_per_foreign', source: 'typed' },
    clearing: 'clearing',
    toHome: atRate(quoted),
  },
});

function sold(quoted: string, amount: string, taxCode: 'standard_sale' | 'zero_sale', given: Partial<InvoiceDraftFields> = {}) {
  const taxReason = taxCode === 'zero_sale' ? 'exported_goods' as const : undefined;
  const fields: InvoiceDraftFields = {
    customer: 'Example Customer', date: '2026-06-10', dueDate: '2026-07-10', currency: 'USD', reference: null, note: null,
    lines: [{ description: 'Work', account: '200', amount, taxCode, tax: null, ...(taxReason && { taxReason }) }],
    ...given,
  };
  const sale = bookSale('d1', fields, { has: true, sender: false, given: false }, selling(quoted));
  assert.ok(!('refused' in sale));
  const [{ tax, gross, home }] = sale.lines as [typeof sale.lines[number]];
  const document: OpenDocument = {
    id: 'one', kind: 'invoice', number: 'A-1', supplied: fields.moneyFrom ?? fields.date!, currency: 'USD', paid: 0n, released: 0n, dueSinceIssue: false,
    lines: [{ taxRow: 'row', gross, tax, dueGross: 0n, dueTax: 0n, supplyInfo: null, home: { gross: home!.gross, tax: home!.tax, dueGross: 0n, dueTax: 0n } }],
  };
  return { sale, document };
}

const account = (code: string, role: string): Account => ({ id: code, code, role, bank: false });
const accounts = [
  { id: 'usd', code: '100', role: null, bank: true }, account('610', 'receivable'), account('820', 'tax'),
  account('810', 'tax_pending'), account('830', 'fx_clearing'), account('840', 'fx_result'),
];
const settings = { startsOn: '2024-04-01', registered: true, basis: 'payments', filingMonths: 6, cycleEndMonth: 3, balanceMonth: 3, rounding: 'per_line' } as const;

function received(document: OpenDocument, date: string, part: Part, amount: bigint, into?: string) {
  const line = { date, amount, currency: into ? 'USD' : 'NZD', bank: 'usd' };
  const foreign = into ? { currency: 'NZD', toHome: atRate(into), carried: undefined, clearing: '830', result: '840' } : undefined;
  const result = judgeCoding([part], { line, accounts, documents: [document], country: newZealand, settings, invoicesOpen: false, ...(foreign && { foreign }) });
  assert.ok('lines' in result, JSON.stringify('refused' in result && result.refused));
  const [paid] = result.paid;
  const [held] = document.lines as [OpenDocument['lines'][number]];
  const [due] = paid!.dues;
  const after: OpenDocument = {
    ...document,
    paid: document.paid + paid!.amount,
    released: document.released! + paid!.released!,
    lines: [{
      ...held,
      dueGross: held.dueGross + due!.gross,
      dueTax: held.dueTax + due!.tax,
      home: { ...held.home!, dueGross: held.home!.dueGross + due!.home!.gross, dueTax: held.home!.dueTax + due!.home!.tax },
    }],
  };
  const gain = result.lines.filter((each) => each.account === '840').reduce((sum, { side, amount }) => sum + (side === 'credit' ? amount : -amount), 0n);
  return { released: paid!.released, tax: paid!.tax, gain, document: after };
}

function standing({ lines: [held], paid, released }: OpenDocument, dueSinceIssue = false): Creditable {
  const { gross, tax, dueGross, dueTax, home } = held!;
  return {
    of: 'invoice', currency: 'USD', home: 'NZD', date: '2026-06-10', paid, released: released!, openItem: false, dueSinceIssue,
    lines: [{
      account: 'sales', code: 'standard_sale', tax, gross, creditedTax: 0n, creditedGross: 0n, unheld: false, written: false, pending: false,
      dueGross: dueSinceIssue ? gross : dueGross,
      dueTax: dueSinceIssue ? tax : dueTax,
      home: { ...home!, creditedGross: 0n, creditedTax: 0n, ...(dueSinceIssue && { dueGross: home!.gross, dueTax: home!.tax }) },
    }],
  };
}

test('case 1: zero-rated USD paid in full in USD at another rate', () => {
  const { sale, document } = sold('1.60', '100000', 'zero_sale');
  assert.equal(sale.inBooks!.total, 160000n);
  const paid = received(document, '2026-07-05', { document: 'one', amount: '1000.00' }, 100000n, '1.70');
  assert.deepEqual([paid.released, paid.gain, paid.tax], [160000n, 10000n, 0n]);
});

function halfPaid() {
  const { sale, document } = sold('1.60', '115000', 'standard_sale');
  assert.deepEqual(sale.inBooks, { currency: 'NZD', total: 184000n, tax: 24000n });
  return received(document, '2026-07-05', { document: 'one', amount: '950.00', settles: '575.00' }, 95000n);
}

test('case 2: USD with GST paid in two parts across two GST periods, one in NZD', () => {
  const first = halfPaid();
  assert.deepEqual([first.released, first.gain, first.tax], [92000n, 3000n, 12000n]);
  const second = received(first.document, '2026-10-05', { document: 'one', amount: '575.00' }, 57500n, '1.55');
  assert.deepEqual([second.released, second.gain, second.tax], [92000n, -2875n, 12000n]);
});

const given = { date: '2026-07-20', today: '2026-08-10', spread: paidInPart };

function creditedAfterHalf(dueSinceIssue: boolean) {
  const held = standing(halfPaid().document, dueSinceIssue);
  const credit = judgeCredit([{ line: 1, gross: 23000n }], held, given);
  assert.ok(!('refused' in credit));
  return { held, credit };
}

test('case 3: a credit note after part payment is at the rate of the invoice', () => {
  const payments = creditedAfterHalf(false);
  assert.deepEqual(payments.credit[0]!.home, { net: 32000n, tax: 4800n, gross: 36800n });
  assert.deepEqual(adjustedAtHome(payments.held, payments.credit, []).moved, []);
  const invoice = creditedAfterHalf(true);
  assert.deepEqual(invoice.credit[0]!.home, { net: 32000n, tax: 4800n, gross: 36800n });
  assert.deepEqual(adjustedAtHome(invoice.held, invoice.credit, []).moved.map(({ inHome }) => inHome.tax), [-4800n]);
});

test('case 4: writing off the rest takes exactly what the books still carry, at the rate of the invoice', () => {
  for (const dueSinceIssue of [false, true]) {
    const { held, credit } = creditedAfterHalf(dueSinceIssue);
    const [line] = held.lines as [Creditable['lines'][number]];
    const [taken] = credit;
    const after: Creditable = {
      ...held,
      lines: [{
        ...line,
        creditedGross: taken!.gross,
        creditedTax: taken!.tax,
        dueGross: dueSinceIssue ? line.gross - taken!.gross : line.dueGross,
        dueTax: dueSinceIssue ? line.tax - taken!.tax : line.dueTax,
        home: {
          ...line.home!,
          creditedGross: taken!.home!.gross,
          creditedTax: taken!.home!.tax,
          dueGross: dueSinceIssue ? line.home!.gross - taken!.home!.gross : line.home!.dueGross,
          dueTax: dueSinceIssue ? line.home!.tax - taken!.home!.tax : line.home!.dueTax,
        },
      }],
    };
    const off = judgeBadDebt({ date: '2026-08-01', amount: 34500n, account: 'bad' }, after, { today: '2026-08-10' });
    assert.ok(!('refused' in off));
    assert.deepEqual(off.map(({ gross, tax, home }) => [gross, tax, home]), [[34500n, 4500n, { net: 48000n, tax: 7200n, gross: 55200n }]]);
    assert.equal(184000n - held.released - taken!.home!.gross - off[0]!.home!.gross, 0n);
  }
});

test('case 4 for an invoice from the opening list: the home value given then is written off, to the cent', () => {
  const home = { gross: 171001n, tax: 0n, creditedGross: 0n, creditedTax: 0n, dueGross: 51300n, dueTax: 0n };
  const held: Creditable = {
    of: 'invoice', currency: 'USD', home: 'NZD', date: '2026-02-10', paid: 30000n, released: 51300n, openItem: true, dueSinceIssue: false,
    lines: [{ account: 'sales', code: '', tax: 0n, gross: 100000n, creditedTax: 0n, creditedGross: 0n, dueGross: 30000n, dueTax: 0n, unheld: false, written: false, pending: false, home }],
  };
  const off = judgeBadDebt({ date: '2026-08-01', amount: 70000n, account: 'bad' }, held, { today: '2026-08-10', openedOn: '2026-03-31' });
  assert.ok(!('refused' in off));
  assert.deepEqual(off.map(({ gross, home }) => [gross, home!.gross]), [[70000n, 119701n]]);
});

test('case 5: zero-rated USD invoice of 10 June with half paid 3 June, booked at the rate of 3 June', () => {
  const { sale, document } = sold('1.58', '100000', 'zero_sale', { moneyFrom: '2026-06-03' });
  assert.equal(sale.inBooks!.total, 158000n);
  const first = received(document, '2026-06-03', { document: 'one', amount: '500.00' }, 50000n, '1.58');
  assert.deepEqual([first.released, first.gain], [79000n, 0n]);
  const rest = received(first.document, '2026-07-05', { document: 'one', amount: '500.00' }, 50000n, '1.65');
  assert.deepEqual([rest.released, rest.gain], [79000n, 3500n]);
});
