import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readDelivery, readPayments, type Delivery, type DeliveryRequest, type SetAside } from './delivery.ts';
import { judgeDelivery, type Kept } from './intake.ts';

const nzd = (amount: string) => ({ amount, currency: 'NZD' });
const payment = { id: 'p1', gateway: 'card', date: '2026-07-09', amount: nzd('100'), applied_amount: null, fee: null };
const other = { ...payment, id: 'p2', amount: nzd('1050') };
const line = { description: 'Consulting', net: nzd('1000'), tax: nzd('150'), treatment: 'TAX_TREATMENT_UNSPECIFIED', zero_rating_ground: '' };
const request: DeliveryRequest = {
  contact: { source_id: 'c1', changed_at: '2026-07-01T00:00:00Z', name: 'Example Ltd', email: '', country: 'NZ', address_lines: [], tax_number: '' },
  invoice: { id: 'i1', number: 'INV-1', billing_date: '2026-07-01', total: nzd('1150'), tax_total: nzd('150'), closed: false, lines: [line] },
  payments: [],
  credit_notes: [],
  applied_credits: [],
  refunds: [],
  sent_at: '2026-07-09T00:00:00Z',
};
const left: SetAside = { '["card","p1"]': [readPayments({ ...request, payments: [payment] })[0]!.terms] };
const read = (change: Partial<DeliveryRequest> = {}, setAside = left) =>
  readDelivery({ ...request, ...change }, new Date('2026-07-10T00:00:00Z'), '2026-07-11', setAside) as Delivery;
const kept: Kept = { accepted: read({}, {}).content };
const judge = (change: Partial<DeliveryRequest>) => judgeDelivery(kept, read(change));

test('a payment left out and sent again unchanged counts for nothing', () => {
  assert.deepEqual(judge({ payments: [payment] }), { outcome: 'UNCHANGED' });
  assert.deepEqual(judge({ payments: [payment, other] }), { outcome: 'ACCEPTED', payments: ['["card","p2"]'] });
  assert.deepEqual(judge({ payments: [] }), { outcome: 'UNCHANGED' });
});

test('money left out still counts towards a closed invoice, and not towards too much paid', () => {
  const closed = { ...request.invoice!, closed: true };
  assert.equal(read({ invoice: closed, payments: [payment, other] }).held, undefined);
  assert.equal(read({ invoice: closed, payments: [other] }).held, 'UNPAID_CLOSED');
  const whole = { ...other, amount: nzd('1150') };
  assert.equal(read({ payments: [payment, whole] }).held, undefined);
  assert.equal(read({ payments: [payment, whole] }, {}).held, 'OVERPAID');
});

test('a payment left out that comes again with other terms holds the delivery', () => {
  for (const changed of [{ amount: nzd('90') }, { date: '2026-07-08' }]) {
    const delivery = read({ payments: [{ ...payment, ...changed }, other] });
    assert.deepEqual(delivery.again, ['p1'], JSON.stringify(changed));
    assert.deepEqual(judgeDelivery(kept, delivery), { outcome: 'HELD', reason: 'DISMISSED_BEFORE', repeat: false });
  }
});

test('only a payment that can be shown is left out', () => {
  const bad = [{ id: ' \n' }, { gateway: 'Card' }, { date: '9 July' }, { amount: nzd('0') }, { amount: nzd('1.5') }, { amount: null }, { applied_amount: { amount: '100', currency: 'AUD' } }];
  assert.deepEqual(readPayments({ ...request, payments: bad.map((change) => ({ ...payment, ...change })) }), []);
});

test('the content of a delivery hashes as it did before payments could be left out', () => {
  assert.equal(read({ payments: [payment] }, {}).content.hash, '6e3a781e7076ae75f102ba0dd42036331b5be7654639b813c5e27eeeeb6dc5f0');
});
