import assert from 'node:assert/strict';
import test from 'node:test';
import { documentTaxDue, paidInPart, split } from '../countries/nz/tax.ts';
import { bookInvoice, bookPayments, repaying, type Books, type Booking, type Entry } from './booking.ts';
import type { Sale, SalePayment } from './delivery.ts';

const books: Books = {
  currency: 'NZD',
  settings: { registered: true, basis: 'payments', filingMonths: 2, cycleEndMonth: 3, balanceMonth: 3, rounding: 'per_line' },
  tax: { split, paidInPart, documentTaxDue },
  accounts: { receivable: 'receivable', sales: 'sales', tax: 'tax', taxPending: 'pending' },
  gateway: (gateway) => (gateway === 'card' ? 'clearing' : undefined),
};
const payment = (key: string, date: string, applied: bigint): SalePayment =>
  ({ key, id: key, gateway: 'card', date, currency: 'NZD', applied });
const sale: Sale = {
  number: 'INV-1',
  date: '2026-07-01',
  currency: 'NZD',
  lines: [
    { code: 'standard_sale', net: 100_000n, tax: 15_000n },
    { code: 'exempt', net: 30_000n, tax: 0n },
    { code: 'outside', net: 0n, tax: 0n },
  ],
  payments: [],
};
const booked = (change: Partial<Sale> = {}, given = books) => {
  const booking = bookInvoice('i1', { ...sale, ...change }, given);
  assert.ok('lines' in booking);
  return booking as Booking;
};
const reason = (change: Partial<Sale>, given = books) => {
  const booking = bookInvoice('i1', { ...sale, ...change }, given);
  return 'reason' in booking ? booking.reason : undefined;
};
const shown = (entry?: Entry) => entry?.lines.map(({ account, side, amount }) => `${side} ${account} ${amount}`);

test('an invoice owes its total, and its tax waits to be paid', () => {
  const { lines, invoice, payments } = booked();
  assert.equal(lines.length, 2);
  assert.match(invoice!.key, /^acc:inv\/[0-9a-f]{32}\/1$/);
  assert.equal(invoice!.date, '2026-07-01');
  assert.deepEqual(shown(invoice), ['debit receivable 145000', 'credit sales 130000', 'credit pending 15000']);
  assert.deepEqual(payments, []);
});

test('part payments clear into the gateway account and release tax to the cent, in date order', () => {
  const { payments, lines } = booked({ payments: [payment('b', '2026-07-09', 95_000n), payment('a', '2026-06-30', 50_000n)] });
  assert.deepEqual(payments.map(({ key, entry }) => [key, entry.date]), [
    ['a', '2026-06-30'],
    ['b', '2026-07-09'],
  ]);
  assert.deepEqual(shown(payments[0]!.entry), [
    'debit clearing 50000',
    'credit receivable 50000',
    'debit pending 5172',
    'credit tax 5172',
  ]);
  assert.deepEqual(shown(payments[1]!.entry), [
    'debit clearing 95000',
    'credit receivable 95000',
    'debit pending 9828',
    'credit tax 9828',
  ]);
  assert.deepEqual(lines.map(({ dueGross, dueTax }) => [dueGross, dueTax]), [
    [115_000n, 15_000n],
    [30_000n, 0n],
  ]);
});

test('payments of one day release the same tax in whatever order they are sent', () => {
  const one = payment('a', '2026-07-09', 50_000n);
  const other = payment('b', '2026-07-09', 95_000n);
  const given = booked({ payments: [one, other] });
  assert.deepEqual(booked({ payments: [other, one] }), given);
  assert.equal(new Set([given.invoice!, ...given.payments.map(({ entry }) => entry)].map(({ key }) => key)).size, 3);
  assert.notEqual(given.invoice!.key, (bookInvoice('i2', sale, books) as Booking).invoice!.key);
});

test('without registration no tax moves, and an invoice with no money has no entry', () => {
  const unregistered = { ...books, settings: undefined };
  const lines = [{ code: 'outside' as const, net: 1000n, tax: 0n }];
  const { payments } = booked({ lines, payments: [payment('a', '2026-07-09', 1000n)] }, unregistered);
  assert.deepEqual(shown(payments[0]!.entry), ['debit clearing 1000', 'credit receivable 1000']);
  assert.equal(booked({ lines: [] }).invoice, undefined);
});

test('a sent payment never releases GST below zero, and the settling one releases the rest', () => {
  const [line] = booked({ lines: [{ code: 'standard_sale', net: 80n, tax: 12n }] }).lines;
  const undone = (paid: bigint) => ({ dueGross: paid, dueTax: 2n });
  const released = (before: bigint, applied: bigint) => {
    const standing = { ...line!, ...undone(before), home: { ...line!.home, ...undone(before) } };
    const found = bookPayments('NZD', [standing], before, [payment('a', '2026-07-09', applied)], books);
    assert.ok('booked' in found);
    return found.booked[0]!.dues.map(({ net, tax, gross }) => [net, tax, gross]);
  };
  assert.deepEqual(released(10n, 1n), [[1n, 0n, 1n]]);
  assert.deepEqual(released(11n, 81n), [[71n, 10n, 81n]]);
});

test('what cannot be booked names why', () => {
  assert.equal(reason({ currency: 'USD' }), 'NO_RATE');
  assert.equal(reason({ payments: [{ ...payment('a', '2026-07-09', 1n), currency: 'USD' }] }), 'NO_RATE');
  assert.equal(reason({ payments: [{ ...payment('a', '2026-07-09', 1n), gateway: 'cash' }] }), 'UNKNOWN_GATEWAY');
  assert.equal(reason({}, { ...books, settings: undefined }), 'BAD_VALUE');
  const discounted = [sale.lines[0]!, { code: 'outside' as const, net: -115_000n, tax: 0n }];
  assert.equal(reason({ lines: discounted }), 'BAD_VALUE');
  assert.equal(reason({ lines: [{ code: 'standard_sale', net: 20_000_000n, tax: 3_000_000n }] }), 'BAD_VALUE');
  assert.equal(reason({ date: '2010-09-30' }), 'BAD_VALUE');
  assert.equal(reason({ payments: [payment('a', '2026-07-09', 145_001n)] }), 'BAD_VALUE');
});

const usd: Books = {
  ...books,
  gateway: () => 'clearing',
  foreign: {
    currency: 'USD',
    clearing: 'fx',
    result: 'gain',
    toHome: (minor, date) => (date < '2026-07-09' ? minor * 2n : (minor * 25n) / 10n),
  },
};
const inUsd: Sale = { ...sale, currency: 'USD', lines: [{ code: 'standard_sale', net: 100_00n, tax: 15_00n }] };
const full = (entry?: Entry) =>
  entry?.lines.map(({ account, side, amount, currency = 'USD' }) => `${side} ${account} ${currency} ${amount}`);

test('on the invoice basis a foreign invoice puts its GST on the GST account at the rate of its date', () => {
  const onInvoice: Books = { ...usd, settings: { ...usd.settings!, basis: 'invoice' } };
  const { invoice, issued } = booked(inUsd, onInvoice);
  const gst = invoice!.lines.filter(({ account }) => account === 'tax' || account === 'pending');
  assert.deepEqual(gst.map(({ account, side }) => [account, side]), [['tax', 'credit']]);
  assert.equal(issued.length, 1);
  assert.deepEqual([issued[0]!.tax, issued[0]!.home?.tax], [15_00n, 30_00n]);
});

test('a foreign invoice is booked at the rate of its date, against the clearing account in both currencies', () => {
  const { invoice, lines } = bookInvoice('i1', inUsd, usd) as Booking;
  assert.deepEqual(full(invoice), [
    'debit receivable USD 11500',
    'credit fx USD 11500',
    'debit fx NZD 23000',
    'credit sales NZD 20000',
    'credit pending NZD 3000',
  ]);
  assert.deepEqual(lines[0]!.home, { net: 20000n, tax: 3000n, gross: 23000n, dueGross: 0n, dueTax: 0n });
});

test('a gateway payment holds its value of the day, releases the invoice value, and the difference is the gain', () => {
  const paid = bookInvoice('i1', { ...inUsd, payments: [{ ...payment('a', '2026-07-09', 115_00n), currency: 'USD' }] }, usd) as Booking;
  const { entry, dues, movement } = paid.payments[0]!;
  assert.deepEqual(full(entry), [
    'debit clearing USD 11500',
    'credit receivable USD 11500',
    'debit pending NZD 3000',
    'credit tax NZD 3000',
    'debit fx NZD 5750',
    'credit gain NZD 5750',
  ]);
  assert.deepEqual(dues, [{ line: 0, net: 10000n, tax: 1500n, gross: 11500n, home: { net: 20000n, tax: 3000n, gross: 23000n } }]);
  assert.deepEqual(movement, { account: 'clearing', date: '2026-07-09', foreign: 11500n, home: 28750n });
});

test('a payment into a gateway account below zero books the value left over to the exchange result', () => {
  const later = [{ ...payment('a', '2026-07-09', 115_00n), currency: 'USD' }];
  const [paid] = (bookInvoice('i1', { ...inUsd, payments: later }, usd) as Booking).payments;
  const cleared = repaying({ foreign: -115_00n, home: -30000n }, paid!, usd);
  assert.equal(cleared.movement!.home, 30000n);
  assert.deepEqual(shown(cleared.entry)!.slice(shown(paid!.entry)!.length), ['debit fx 1250', 'credit gain 1250']);
  assert.deepEqual(shown(repaying({ foreign: -115_00n, home: -28000n }, paid!, usd).entry)!.slice(-2), ['credit fx 750', 'debit gain 750']);
  assert.deepEqual(repaying({ foreign: -200_00n, home: -50000n }, paid!, usd), paid);
  assert.equal(repaying({ foreign: 100n, home: 200n }, paid!, usd), paid);
  assert.equal(repaying({ foreign: 0n, home: 0n }, paid!, usd), paid);
  assert.deepEqual(shown(repaying({ foreign: 0n, home: -1000n }, paid!, usd).entry)!.slice(-2), ['debit fx 1000', 'credit gain 1000']);
});

test('part payments release the invoice value to the cent', () => {
  const odd: Sale = { ...inUsd, lines: [{ code: 'outside', net: 100n, tax: 0n }] };
  const rate: Books = { ...usd, foreign: { ...usd.foreign!, toHome: (minor) => (minor * 5n) / 3n } };
  const payments = [33n, 33n, 34n].map((applied, index) => ({ ...payment(`p${index}`, '2026-07-09', applied), currency: 'USD' }));
  const { payments: booked } = bookInvoice('i1', { ...odd, payments }, rate) as Booking;
  const released = booked.map(({ movement, entry }) => {
    const gain = entry.lines.find(({ account }) => account === 'gain');
    return movement!.home - (gain ? (gain.side === 'credit' ? gain.amount : -gain.amount) : 0n);
  });
  assert.deepEqual(released, [55n, 55n, 56n]);
});

test('a foreign amount whose home value is over the limit is refused, for a line or a payment', () => {
  const limitedOn = (day: string): Books => ({
    ...usd,
    foreign: { ...usd.foreign!, toHome: (minor, date) => (date === day ? undefined : minor * 2n) },
  });
  const paid = { ...inUsd, payments: [{ ...payment('a', '2026-07-10', 115_00n), currency: 'USD' }] };
  assert.deepEqual(bookInvoice('i1', paid, limitedOn(inUsd.date)), { reason: 'BAD_VALUE' });
  assert.deepEqual(bookInvoice('i1', paid, limitedOn('2026-07-10')), { reason: 'BAD_VALUE' });
  assert.ok('lines' in bookInvoice('i1', paid, limitedOn('2026-07-11')));
});

test('lines are converted as a running total, so an unchanged rate leaves no gain', () => {
  const cents: Sale = { ...inUsd, lines: [1n, 2n, -1n].map((net) => ({ code: 'outside', net, tax: 0n })) };
  const rate: Books = { ...usd, foreign: { ...usd.foreign!, toHome: (minor) => (minor * 3n) / 2n } };
  const payments = [{ ...payment('a', '2026-07-09', 2n), currency: 'USD' }];
  const booking = bookInvoice('i1', { ...cents, payments }, rate) as Booking;
  assert.deepEqual(booking.lines.map(({ home }) => home.gross), [1n, 3n, -1n]);
  assert.ok(!booking.payments[0]!.entry.lines.some(({ account }) => account === 'gain'));
});

test('a taxed invoice paid in two parts moves its tax at its own rate and its gain at each payment rate', () => {
  const payments = [3300n, 8200n].map((applied, index) => ({ ...payment(`p${index}`, '2026-07-09', applied), currency: 'USD' }));
  const { payments: booked } = bookInvoice('i1', { ...inUsd, payments }, usd) as Booking;
  assert.deepEqual(booked.map(({ dues }) => dues.map(({ tax, home }) => [tax, home.gross, home.tax])), [
    [[430n, 6600n, 861n]],
    [[1070n, 16400n, 2139n]],
  ]);
  assert.deepEqual(booked.map(({ entry }) => entry.lines.find(({ account }) => account === 'gain')?.amount), [1650n, 4100n]);
});

test('a payment before the invoice date is the time of supply', () => {
  const dated: Books = { ...usd, foreign: { ...usd.foreign!, toHome: (minor, date) => (date < inUsd.date ? minor * 3n : minor * 2n) } };
  const early = { ...payment('a', '2026-06-30', 115_00n), currency: 'USD' };
  const { invoice, payments } = bookInvoice('i1', { ...inUsd, payments: [early] }, dated) as Booking;
  assert.ok(invoice!.lines.some(({ account, amount }) => account === 'sales' && amount === 30000n));
  assert.ok(!payments[0]!.entry.lines.some(({ account }) => account === 'gain'));
});

test('a payment in home currency on a booked foreign invoice without a rate waits, and is not posted as foreign money', () => {
  const { lines } = bookInvoice('i1', inUsd, usd) as Booking;
  const later = [payment('a', '2026-07-09', 115_00n)];
  assert.deepEqual(bookPayments('USD', lines, 0n, later, books), { reason: 'NO_RATE' });
  assert.deepEqual(reason({ payments: [{ ...later[0]!, currency: 'USD' }] }), 'NO_RATE');
});

test('a payment releases only what earlier payments and credits have not', () => {
  const { lines } = bookInvoice('i1', inUsd, usd) as Booking;
  const later = [{ ...payment('a', '2026-07-09', 115_00n), currency: 'USD' }];
  const released = (before: bigint) => {
    const found = bookPayments('USD', lines, 0n, later, { ...usd, settings: undefined }, before);
    assert.deepEqual('reason' in found ? found.reason : undefined, undefined);
    return 'booked' in found ? found.booked[0]!.released : undefined;
  };
  const whole = released(0n)!;
  assert.equal(released(5n), whole - 5n);
  assert.equal(released(whole + 1n), 0n);
});

test('a foreign invoice without its rate, or paid in another currency, waits', () => {
  assert.equal(reason({ currency: 'USD' }), 'NO_RATE');
  const other = payment('a', '2026-07-09', 115_00n);
  assert.deepEqual(bookInvoice('i1', { ...inUsd, payments: [other] }, usd), { reason: 'NO_RATE' });
});

test('on the invoice basis the GST is due when the invoice is booked, and a payment moves none', () => {
  const onInvoice: Books = { ...books, settings: { ...books.settings!, basis: 'invoice' } };
  const sameDay = payment('a', '2026-07-01', 145_000n);
  const { invoice, issued, payments } = booked({ payments: [sameDay] }, onInvoice);
  assert.deepEqual(shown(invoice), ['debit receivable 145000', 'credit sales 130000', 'credit tax 15000']);
  assert.deepEqual(issued.map(({ line, net, tax, gross }) => [line, net, tax, gross]), [
    [0, 100_000n, 15_000n, 115_000n],
    [1, 30_000n, 0n, 30_000n],
  ]);
  assert.deepEqual(payments[0]!.dues, []);
  assert.deepEqual(shown(payments[0]!.entry), ['debit clearing 145000', 'credit receivable 145000']);
  assert.deepEqual(booked({ payments: [sameDay] }).issued, []);
  const inTwo = [sameDay, payment('b', '2026-07-09', 1n)];
  assert.equal(reason({ payments: inTwo }, onInvoice), 'BAD_VALUE');
});

test('on the invoice basis a payment dated before the invoice moves no GST either, and no unpaid GST account is asked for', () => {
  const accounts = {
    ...books.accounts,
    get taxPending(): string {
      throw new Error('there is no unpaid GST account on this basis');
    },
  };
  const onInvoice: Books = { ...books, accounts, settings: { ...books.settings!, basis: 'invoice' } };
  const { invoice, issued, payments } = booked({ payments: [payment('a', '2026-06-20', 50_000n)] }, onInvoice);
  assert.equal(invoice!.date, '2026-07-01');
  assert.deepEqual(issued.map(({ line, net, tax, gross }) => [line, net, tax, gross]), [
    [0, 100_000n, 15_000n, 115_000n],
    [1, 30_000n, 0n, 30_000n],
  ]);
  assert.deepEqual(shown(payments[0]!.entry), ['debit clearing 50000', 'credit receivable 50000']);
});

test('GST returned in the old books goes against the opening balances and makes no due', () => {
  const onInvoice: Books = { ...books, settings: { ...books.settings!, basis: 'invoice' }, returnedGstAccount: 'opening' };
  const { invoice, issued } = booked({}, onInvoice);
  assert.deepEqual(shown(invoice), ['debit receivable 145000', 'credit sales 130000', 'credit opening 15000']);
  assert.deepEqual(issued, []);
});
