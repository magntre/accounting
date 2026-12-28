import assert from 'node:assert/strict';
import test from 'node:test';
import { readDelivery, type Content, type Delivery, type DeliveryRequest } from './delivery.ts';
import { judgeDelivery, type Kept } from './intake.ts';

const content: Content = { hash: 'h1', fields: 'f1', closed: false, payments: { p1: 't1' } };
const contact = { sourceId: 'c1', changedAt: 1n, name: 'Example Ltd', email: '', country: 'NZ', addressLines: [], taxNumber: '' };
const delivery: Delivery = { invoiceId: 'i1', sentAt: 20n, contact, content };
const held = { hash: 'h1', reason: 'LINES_TOTAL', envelope: false } as const;

const judge = (kept: Kept, change: Partial<Delivery> = {}) => judgeDelivery(kept, { ...delivery, ...change });
const holding = (reason: string, repeat = false) => ({ outcome: 'HELD', reason, repeat });
const after = (change: Partial<Content>, reason?: Delivery['held']) =>
  judge({ newestSentAt: 10n, accepted: content }, { content: { ...content, hash: 'h2', ...change }, held: reason });

test('a new invoice is accepted with its payments, or held for its reason', () => {
  assert.deepEqual(judge({}), { outcome: 'ACCEPTED', payments: ['p1'] });
  assert.deepEqual(judge({}, { held: 'TAX_RATE' }), holding('TAX_RATE'));
});

test('a left out invoice stays out, and only a cancelled unpaid copy is taken without asking', () => {
  const left = { newestSentAt: 10n, accepted: content, dismissed: {}, leftOut: true };
  const sent = (change: Partial<Content>) => judge(left, { content: { ...content, ...change } });
  assert.deepEqual(sent({}), { outcome: 'UNCHANGED' });
  assert.deepEqual(sent({ hash: 'h2', payments: { p1: 't1', p2: 't2' } }), holding('DISMISSED_BEFORE'));
  assert.deepEqual(sent({ hash: 'h2', closed: true }), holding('DISMISSED_BEFORE', true));
  assert.deepEqual(sent({ hash: 'h2', closed: true, fields: 'other' }), holding('DISMISSED_BEFORE'));
});

test('a held delivery sent again is answered as held, whatever its time and its cause', () => {
  assert.deepEqual(judge({ newestSentAt: 30n, held }), holding('LINES_TOTAL', true));
  assert.deepEqual(judge({ held }, { sentAt: undefined }), holding('LINES_TOTAL', true));
  assert.deepEqual(judge({ held }, { content: { ...content, hash: 'h2' } }), { outcome: 'ACCEPTED', payments: ['p1'] });
});

test('one held for its time or contact is judged afresh', () => {
  const envelope = { ...held, reason: 'BAD_VALUE', envelope: true } as const;
  assert.deepEqual(judge({ held: envelope }), { outcome: 'ACCEPTED', payments: ['p1'] });
});

test('dismissed content is never taken, and another copy waits for the owner unless the invoice was booked', () => {
  const dismissed = { h1: 'BAD_VALUE' } as const;
  const other = { hash: 'h2', reason: 'TAX_RATE', envelope: false } as const;
  assert.deepEqual(judge({ dismissed }), holding('BAD_VALUE', true));
  assert.deepEqual(judge({ newestSentAt: 30n, held: other, dismissed }), holding('BAD_VALUE', true));
  const changed = { content: { ...content, hash: 'h2' } };
  assert.deepEqual(judge({ dismissed }, changed), holding('DISMISSED_BEFORE'));
  assert.deepEqual(judge({ dismissed }, { ...changed, held: 'TAX_RATE', contact: undefined }), holding('DISMISSED_BEFORE'));
  assert.deepEqual(judge({ dismissed, accepted: content }, changed), { outcome: 'ACCEPTED', payments: [] });
});

test('dismissing a badly sent copy of a booked invoice leaves a good copy unchanged', () => {
  const kept = { accepted: content, dismissed: { h1: 'BAD_VALUE' } } as const;
  assert.deepEqual(judge(kept), { outcome: 'UNCHANGED' });
  assert.deepEqual(judge(kept, { sentAt: undefined }), holding('BAD_VALUE', true));
  assert.deepEqual(judge(kept, { contact: undefined }), holding('BAD_VALUE', true));
});

test('an older delivery is stale and one of the same time is not', () => {
  assert.deepEqual(judge({ newestSentAt: 21n }), { outcome: 'STALE' });
  assert.deepEqual(judge({ newestSentAt: 21n }, { contact: undefined }), { outcome: 'STALE' });
  assert.deepEqual(judge({ newestSentAt: 20n }), { outcome: 'ACCEPTED', payments: ['p1'] });
});

test('a bad time or contact holds it, accepted content or not', () => {
  assert.deepEqual(judge({ accepted: content, newestSentAt: 30n }, { sentAt: undefined }), holding('BAD_VALUE'));
  assert.deepEqual(judge({ accepted: content }, { contact: undefined }), holding('BAD_VALUE'));
});

test('the accepted content again is unchanged, also when it now breaks a rule', () => {
  assert.deepEqual(judge({ accepted: content, newestSentAt: 10n }), { outcome: 'UNCHANGED' });
  assert.deepEqual(judge({ accepted: content }, { held: 'PAYMENT_ID_IN_USE' }), { outcome: 'UNCHANGED' });
});

test('new payments and closing are accepted', () => {
  assert.deepEqual(after({ payments: { p1: 't1', p2: 't2' } }), { outcome: 'ACCEPTED', payments: ['p2'] });
  assert.deepEqual(after({ closed: true }), { outcome: 'ACCEPTED', payments: [] });
  assert.deepEqual(after({ closed: true }, 'UNPAID_CLOSED'), holding('UNPAID_CLOSED'));
});

test('a removed payment or a changed field is held', () => {
  assert.deepEqual(after({ payments: { p2: 't2' }, fields: 'f2' }), holding('PAYMENT_REMOVED'));
  assert.deepEqual(after({ fields: 'f2' }, 'TAX_RATE'), holding('CHANGED'));
  assert.deepEqual(after({ payments: { p1: 't9' } }), holding('CHANGED'));
  const reopened = judge({ accepted: { ...content, closed: true } }, { content: { ...content, hash: 'h2' } });
  assert.deepEqual(reopened, holding('CHANGED'));
});

test('other content that only adds what is not booked yet is held for that', () => {
  assert.deepEqual(after({}, 'CREDIT_NOT_SUPPORTED'), holding('CREDIT_NOT_SUPPORTED'));
});

test('what is read of a request again is unchanged, and with one payment more adds that one', () => {
  const nzd = (amount: string) => ({ amount, currency: 'NZD' });
  const payment = { id: 'p1', gateway: 'card', date: '2026-07-09', amount: nzd('100'), applied_amount: null, fee: null };
  const line = { description: 'Consulting', net: nzd('1000'), tax: nzd('150'), treatment: 'TAX_TREATMENT_UNSPECIFIED', zero_rating_ground: '' };
  const request: DeliveryRequest = {
    contact: { source_id: 'c1', changed_at: '2026-07-01T00:00:00Z', name: 'Example Ltd', email: '', country: 'NZ', address_lines: [], tax_number: '' },
    invoice: { id: 'i1', number: 'INV-1', billing_date: '2026-07-01', total: nzd('1150'), tax_total: nzd('150'), closed: false, lines: [line] },
    payments: [payment],
    credit_notes: [],
    applied_credits: [],
    refunds: [],
    sent_at: '2026-07-09T00:00:00Z',
  };
  const read = (change: Partial<DeliveryRequest> = {}) =>
    readDelivery({ ...request, ...change }, new Date('2026-07-10T00:00:00Z'), '2026-07-11') as Delivery;
  const accepted = read().content;
  assert.deepEqual(judgeDelivery({ accepted }, read()), { outcome: 'UNCHANGED' });
  assert.deepEqual(judgeDelivery({ accepted }, read({ payments: [{ ...payment, id: 'p2' }, payment] })), {
    outcome: 'ACCEPTED',
    payments: ['["card","p2"]'],
  });
  const changes: Partial<DeliveryRequest>[] = [
    { invoice: { ...request.invoice!, billing_date: '2026-07-02' } },
    { invoice: { ...request.invoice!, lines: [{ ...line, description: 'Advice' }] } },
    { payments: [{ ...payment, amount: nzd('90') }] },
  ];
  for (const change of changes) {
    assert.deepEqual(judgeDelivery({ accepted }, read(change)), holding('CHANGED'), JSON.stringify(change));
  }
});
