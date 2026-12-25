import assert from 'node:assert/strict';
import test from 'node:test';
import { codesFor, readDelivery, type DeliveryRequest } from './delivery.ts';

const now = new Date('2026-07-10T00:00:00Z');
const nzd = (amount: string) => ({ amount, currency: 'NZD' });
const usd = (amount: string) => ({ amount, currency: 'USD' });
const line = { description: 'Consulting', net: nzd('1000'), tax: nzd('150'), treatment: 'TAX_TREATMENT_UNSPECIFIED', zero_rating_ground: '' };
const free = { ...line, net: nzd('300'), tax: nzd('0') };
const payment = { id: 'p1', gateway: 'card', date: '2026-07-09', amount: nzd('1450'), applied_amount: null, fee: null };
const invoice = {
  id: 'i1',
  number: 'INV-1',
  billing_date: '2026-07-01',
  total: nzd('1450'),
  tax_total: nzd('150'),
  closed: true,
  lines: [line, { ...free, treatment: 'TAX_TREATMENT_EXEMPT' }],
};
const note = { id: 'n1', number: 'CN-1', date: '2026-07-02', lines: [] };
const credit = { id: 'a1', date: '2026-07-02', amount: null };
const refund = { id: 'r1', gateway: 'card', date: '2026-07-02', amount: null, applied_amount: null };
const request: DeliveryRequest = {
  contact: {
    source_id: 'c1',
    changed_at: '2026-07-01T00:00:00Z',
    name: 'Example Ltd',
    email: '',
    country: 'NZ',
    address_lines: [],
    tax_number: '',
  },
  invoice,
  payments: [payment],
  credit_notes: [],
  applied_credits: [],
  refunds: [],
  sent_at: '2026-07-09T00:00:00Z',
};

const read = (change: Partial<DeliveryRequest> = {}) => {
  const delivery = readDelivery({ ...request, ...change }, now, '2026-07-11');
  assert.ok('invoiceId' in delivery);
  return delivery;
};
const billed = (change: object) => read({ invoice: { ...invoice, ...change } as typeof invoice }).held;
const paid = (change: object) => read({ payments: [{ ...payment, ...change }] }).held;
const lines = (change: object) => billed({ lines: [line, { ...free, treatment: 'TAX_TREATMENT_EXEMPT', ...change }] });

test('a sound invoice is held for nothing', () => {
  const sound = read();
  assert.equal(sound.held, undefined);
  assert.deepEqual([sound.invoiceId, sound.contact?.name], ['i1', 'Example Ltd']);
  assert.equal(sound.sentAt, BigInt(Date.parse(request.sent_at)) * 1_000_000n);
  assert.equal(billed({ closed: false }), undefined);
  assert.equal(read({ invoice: { ...invoice, closed: false }, payments: [{ ...payment, amount: nzd('1') }] }).held, undefined);
  assert.equal(billed({ number: '\u00a0 INV-1\u2028' }), undefined);
  assert.equal(lines({ treatment: 'TAX_TREATMENT_ZERO_RATED', zero_rating_ground: 'LAND' }), undefined);
  assert.equal(paid({ amount: usd('900'), applied_amount: nzd('1450') }), undefined);
});

test('only an invoice without a usable id cannot be read', () => {
  for (const given of [null, { ...invoice, id: '' }, { ...invoice, id: 'é' }, { ...invoice, id: 'a'.repeat(129) }]) {
    assert.deepEqual(readDelivery({ ...request, invoice: given }, now, '2026-07-11'), { unreadable: true });
  }
});

test('a value that breaks a rule holds the invoice', () => {
  for (const change of [
    { number: ' ' },
    { number: 'a\nb' },
    { number: 'a'.repeat(51) },
    { billing_date: '2026-07-12' },
    { billing_date: '2026-02-30' },
    { total: null },
    { total: nzd('-1') },
    { total: nzd('1.5') },
    { total: nzd('01') },
    { total: nzd('1'.repeat(16)) },
    { tax_total: usd('150') },
    { tax_total: nzd('-1') },
    { lines: Array(201).fill(line) },
  ]) {
    assert.equal(billed(change), 'BAD_VALUE', JSON.stringify(change).slice(0, 80));
  }
  for (const change of [
    { description: '' },
    { description: 'a'.repeat(501) },
    { treatment: 7 },
    { zero_rating_ground: 'LAND' },
    { treatment: 'TAX_TREATMENT_ZERO_RATED', zero_rating_ground: 'BOOKS' },
    { net: null },
    { net: usd('300') },
    { net: nzd('1000'), tax: nzd('150') },
    { net: nzd('1000'), tax: nzd('150'), treatment: 'TAX_TREATMENT_ZERO_RATED' },
    { tax: usd('0') },
  ]) {
    assert.equal(lines(change), 'BAD_VALUE', JSON.stringify(change));
  }
  for (const change of [
    { id: '' },
    { gateway: 'Card' },
    { date: '2026-07-12' },
    { amount: nzd('0') },
    { amount: nzd('-1') },
    { amount: null },
    { amount: { amount: '1', currency: 'nzd' } },
    { applied_amount: nzd('1449') },
    { applied_amount: usd('1450') },
  ]) {
    assert.equal(paid(change), 'BAD_VALUE', JSON.stringify(change));
  }
  assert.equal(read({ payments: Array(101).fill(payment) }).held, 'BAD_VALUE');
});

test('as much as each limit allows is taken', () => {
  const nothing = { ...free, net: nzd('0'), treatment: 'TAX_TREATMENT_EXEMPT' };
  assert.equal(billed({ number: 'a'.repeat(50) }), undefined);
  assert.equal(billed({ lines: [...invoice.lines, ...Array(198).fill(nothing)] }), undefined);
  assert.equal(lines({ description: 'a'.repeat(500) }), undefined);
  const many = Array.from({ length: 100 }, (_, index) => ({ ...payment, id: `p${index}`, amount: nzd('1') }));
  assert.equal(read({ invoice: { ...invoice, closed: false }, payments: many }).held, undefined);
  assert.equal(read({ sent_at: '2026-07-10T00:05:00Z' }).held, undefined);
  assert.equal(billed({ billing_date: '2026-07-11' }), undefined);
  assert.equal(paid({ date: '2026-07-11' }), undefined);
  const most = nzd('9'.repeat(15));
  assert.equal(billed({ total: most, tax_total: nzd('0'), lines: [{ ...nothing, net: most }], closed: false }), undefined);
});

test('each reason an invoice cannot be booked is named', () => {
  assert.equal(billed({ total: nzd('1451') }), 'LINES_TOTAL');
  assert.equal(billed({ tax_total: nzd('149') }), 'LINES_TOTAL');
  assert.equal(lines({ treatment: 'TAX_TREATMENT_UNSPECIFIED' }), 'NO_TAX_REASON');
  assert.equal(lines({ treatment: 'TAX_TREATMENT_ZERO_RATED' }), 'NO_TAX_REASON');
  assert.equal(lines({ treatment: 'TAX_TREATMENT_ZERO_RATED', zero_rating_ground: 'OTHER' }), 'NO_TAX_REASON');
  assert.equal(billed({ total: usd('1450'), tax_total: usd('150'), lines: [] }), 'LINES_TOTAL');
  assert.equal(read({ payments: [payment, payment] }).held, 'PAYMENT_ID_IN_USE');
  assert.equal(paid({ amount: usd('900') }), 'NO_APPLIED_AMOUNT');
  assert.equal(paid({ amount: { amount: '900', currency: 'GBP' } }), 'CURRENCY_OFF');
  const gbp = (amount: string) => ({ amount, currency: 'GBP' });
  assert.equal(
    read({ invoice: { ...invoice, total: gbp('0'), tax_total: gbp('0'), lines: [] }, payments: [] }).held,
    'CURRENCY_OFF',
  );
  assert.equal(paid({ amount: nzd('1451') }), 'OVERPAID');
  assert.equal(paid({ amount: nzd('1449') }), 'UNPAID_CLOSED');
  assert.equal(paid({ fee: nzd('0') }), 'FEE_NOT_SUPPORTED');
  assert.equal(read({ credit_notes: [note] }).held, 'CREDIT_NOT_SUPPORTED');
  assert.equal(read({ applied_credits: [credit] }).held, 'CREDIT_NOT_SUPPORTED');
  assert.equal(read({ refunds: [refund] }).held, 'REFUND_NOT_SUPPORTED');
});

test('a discount is a line below zero, and spaces in any number are dropped quickly', () => {
  const discount = { ...line, net: nzd('-100'), tax: nzd('-15') };
  assert.equal(billed({ lines: [...invoice.lines, discount], total: nzd('1335'), tax_total: nzd('135'), closed: false }), 'OVERPAID');
  assert.equal(billed({ number: `${' '.repeat(500_000)}A${' '.repeat(500_000)}` }), undefined);
  assert.equal(billed({ number: `A${' '.repeat(500_000)}B` }), 'BAD_VALUE');
});

test('tax is 15% of the net within one minor unit', () => {
  const small = (tax: string) =>
    billed({ lines: [{ ...line, net: nzd('100'), tax: nzd(tax) }], total: nzd(String(100 + Number(tax))), tax_total: nzd(tax), closed: false });
  assert.deepEqual(['13', '14', '16', '17'].map(small), ['TAX_RATE', 'OVERPAID', 'OVERPAID', 'TAX_RATE']);
  const taxed = (tax: string) =>
    billed({ lines: [{ ...line, net: nzd('1003'), tax: nzd(tax) }], total: nzd(String(1003 + Number(tax))), tax_total: nzd(tax), closed: false, });
  assert.equal(taxed('150'), 'OVERPAID');
  assert.equal(taxed('151'), 'OVERPAID');
  assert.equal(taxed('149'), 'TAX_RATE');
  assert.equal(taxed('152'), 'TAX_RATE');
});

test('a time or a contact that breaks a rule is not taken', () => {
  const late = read({ sent_at: '2026-07-10T00:05:00.000000001Z' });
  assert.deepEqual([late.held, late.sentAt, late.contact], ['BAD_VALUE', undefined, undefined]);
  assert.equal(read({ contact: null }).held, 'BAD_VALUE');
  const nameless = read({ contact: { ...request.contact!, name: '' } });
  assert.deepEqual([nameless.held, typeof nameless.sentAt, nameless.contact], ['BAD_VALUE', 'bigint', undefined]);
});

test('a credit, an applied credit or a refund that differs is other content', () => {
  const hash = (change: Partial<DeliveryRequest>) => read(change).content.hash;
  assert.notEqual(hash({ credit_notes: [{ ...note, number: 'CN-2' }] }), hash({ credit_notes: [note] }));
  assert.notEqual(hash({ applied_credits: [{ ...credit, date: '2026-07-03' }] }), hash({ applied_credits: [credit] }));
  assert.notEqual(hash({ refunds: [{ ...refund, gateway: 'bank' }] }), hash({ refunds: [refund] }));
  assert.notEqual(hash({ credit_notes: [{ ...note, id: 'n2' }] }), hash({ credit_notes: [note] }));
  assert.notEqual(hash({ credit_notes: [{ ...note, lines: [line] }] }), hash({ credit_notes: [note] }));
  for (const change of [{ id: 'a2' }, { amount: nzd('1') }]) {
    assert.notEqual(hash({ applied_credits: [{ ...credit, ...change }] }), hash({ applied_credits: [credit] }));
  }
  for (const change of [{ id: 'r2' }, { amount: nzd('1') }, { applied_amount: nzd('1') }]) {
    assert.notEqual(hash({ refunds: [{ ...refund, ...change }] }), hash({ refunds: [refund] }));
  }
});

test('the content is the invoice and what was paid, in any order', () => {
  const second = { ...payment, id: 'p2', amount: nzd('1') };
  const hash = read({ payments: [payment, second] }).content.hash;
  assert.equal(read({ payments: [second, payment], sent_at: '', contact: null }).content.hash, hash);
  assert.equal(read({ invoice: { ...invoice, number: ' INV-1 ' }, payments: [payment, second] }).content.hash, hash);
  assert.notEqual(read({ payments: [payment] }).content.hash, hash);
  const spelledOut = [payment, { ...second, applied_amount: second.amount }];
  assert.equal(read({ payments: spelledOut }).content.hash, hash);
  for (const change of [
    { id: 'i2' },
    { number: 'INV-2' },
    { billing_date: '2026-07-02' },
    { total: nzd('1451') },
    { tax_total: nzd('151') },
    { lines: [line, { ...invoice.lines[1]!, net: nzd('301') }] },
    { lines: [line, { ...invoice.lines[1]!, tax: nzd('1') }] },
    { lines: [line, { ...invoice.lines[1]!, description: 'Travel' }] },
    { lines: [line, { ...invoice.lines[1]!, treatment: 'TAX_TREATMENT_OUTSIDE_SCOPE' }] },
    { lines: [line, { ...invoice.lines[1]!, zero_rating_ground: 'LAND' }] },
  ]) {
    const changed = read({ invoice: { ...invoice, ...change }, payments: [payment, second] });
    assert.notEqual(changed.content.hash, hash, JSON.stringify(change));
  }
  for (const change of [{ date: '2026-07-08' }, { amount: nzd('2') }, { gateway: 'bank' }, { fee: nzd('0') }, { applied_amount: nzd('2') }, { id: 'p3' }]) {
    assert.notEqual(read({ payments: [payment, { ...second, ...change }] }).content.hash, hash, JSON.stringify(change));
  }
  assert.notEqual(read({ invoice: { ...invoice, closed: false }, payments: [payment, second] }).content.hash, hash);
  assert.notEqual(read({ invoice: { ...invoice, lines: [...invoice.lines].reverse() }, payments: [payment, second] }).content.hash, hash);
  assert.notEqual(read({ payments: [payment, second], refunds: [refund] }).content.hash, hash);
});

test('a sound invoice is read as the sale it books', () => {
  const zero = { ...free, treatment: 'TAX_TREATMENT_ZERO_RATED', zero_rating_ground: 'EXPORTED_SERVICES' };
  const { sale } = read({ invoice: { ...invoice, lines: [line, zero] } });
  assert.deepEqual(sale!.lines, [
    { code: 'standard_sale', net: 1000n, tax: 150n },
    { code: 'zero_sale', reason: 'service_to_non_resident', net: 300n, tax: 0n },
  ]);
  assert.deepEqual(sale!.payments, [
    { key: '["card","p1"]', id: 'p1', gateway: 'card', date: '2026-07-09', currency: 'NZD', applied: 1450n },
  ]);
  const treated = (change: object) => {
    const { sale } = read({ invoice: { ...invoice, lines: [line, { ...free, ...change }] } as typeof invoice });
    return [sale!.lines[1]!.code, sale!.lines[1]!.reason];
  };
  const grounded = (zero_rating_ground: string) => treated({ treatment: 'TAX_TREATMENT_ZERO_RATED', zero_rating_ground });
  assert.deepEqual(['EXPORTED_GOODS', 'GOING_CONCERN', 'LAND'].map(grounded), [
    ['zero_sale', 'exported_goods'],
    ['zero_sale', 'going_concern'],
    ['zero_sale', 'land'],
  ]);
  assert.deepEqual(treated({ treatment: 'TAX_TREATMENT_EXEMPT' }), ['exempt', undefined]);
  assert.deepEqual(treated({ treatment: 'TAX_TREATMENT_OUTSIDE_SCOPE' }), ['outside', undefined]);
  const held = read({ invoice: { ...invoice, total: nzd('1') } });
  assert.deepEqual([held.held, held.sale], ['LINES_TOTAL', undefined]);
});

test('accepting takes a tax figure, and a closed shortfall only when held for it, with a code for each line', () => {
  const lines = [{ ...line, tax: nzd('100') }, free];
  const total = { total: nzd('1400'), tax_total: nzd('100'), lines, closed: true };
  const sent = { ...request, invoice: { ...invoice, ...total }, payments: [] };
  const taken = (codes?: string, unpaid = true) => {
    const chosen = codes === undefined ? undefined : codesFor(lines, codes);
    const read = readDelivery(sent, now, '2026-07-11', { codes: chosen, unpaid });
    assert.ok(!('unreadable' in read));
    return read.held ?? read.sale!.lines.map(({ code, reason, tax }) => [code, reason, tax]);
  };
  assert.equal(taken(), 'NO_TAX_REASON');
  assert.equal(taken('standard_sale,exempt', false), 'UNPAID_CLOSED');
  assert.deepEqual(taken('standard_sale,zero_sale:exported_goods'), [
    ['standard_sale', undefined, 100n],
    ['zero_sale', 'exported_goods', 0n],
  ]);
  for (const codes of [
    'standard_sale',
    'exempt,exempt',
    'standard_sale,standard_sale',
    'standard_sale,zero_sale',
    'standard_sale,zero_sale:other',
    'standard_sale,exempt:land',
    'standard_sale,outside::',
    'standard_sale,taxed',
  ]) {
    assert.equal(codesFor(lines, codes), undefined, codes);
  }
});

test('what was accepted stays accepted when only payments are added', () => {
  const lines = [{ ...line, tax: nzd('100') }, free];
  const total = { total: nzd('1400'), tax_total: nzd('100'), lines, closed: true };
  const sent = { ...request, invoice: { ...invoice, ...total }, payments: [{ ...request.payments[0]!, amount: nzd('100') }] };
  const first = readDelivery(sent, now, '2026-07-11');
  assert.ok(!('unreadable' in first));
  const booked = first.content;
  assert.equal(first.held, 'TAX_RATE');
  const again = first.onceBooked!(booked)!;
  assert.deepEqual([again.held, again.sale!.lines.length], [undefined, 2]);
  assert.equal(first.onceBooked!({ ...booked, closed: false })!.held, 'UNPAID_CLOSED');
  const shortfall = readDelivery(sent, now, '2026-07-11', { unpaid: true });
  assert.ok(!('unreadable' in shortfall));
  assert.equal(shortfall.held, 'NO_TAX_REASON');
  assert.equal(shortfall.onceBooked!({ ...booked, closed: false })!.held, undefined);
  assert.equal(first.onceBooked!({ ...booked, fields: 'other' }), undefined);
});
