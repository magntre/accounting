import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Delivery } from './delivery.ts';
import type { Kept } from './intake.ts';
import { keptAfter } from './store.ts';

const content = { hash: 'new', fields: 'f', closed: false, payments: {} };
const old = { ...content, hash: 'old' };
const contact = {} as NonNullable<Delivery['contact']>;
const delivery: Delivery = { invoiceId: 'i-1', sentAt: 20n, contact, content };
const held = { hash: 'old', reason: 'TAX_RATE' as const, envelope: false };
const kept: Kept = { newestSentAt: 10n, accepted: old, held };

test('what is kept of an invoice after a delivery', () => {
  assert.equal(keptAfter(kept, delivery, { outcome: 'STALE' }), kept);
  assert.deepEqual(keptAfter(kept, delivery, { outcome: 'ACCEPTED', payments: [] }), {
    newestSentAt: 20n,
    accepted: content,
    held: undefined,
  });
  const corrected = { ...kept, accepted: { ...old, byHand: true as const } };
  assert.deepEqual(keptAfter(corrected, delivery, { outcome: 'ACCEPTED', payments: [] }).accepted, { ...content, byHand: true });
  assert.deepEqual(keptAfter(kept, delivery, { outcome: 'UNCHANGED' }), { newestSentAt: 20n, accepted: old, held: undefined });
  const repeat = { outcome: 'HELD', reason: 'TAX_RATE', repeat: true } as const;
  assert.deepEqual(keptAfter(kept, { ...delivery, sentAt: 5n }, repeat), kept);
});

test('a new hold replaces the old one and says whether the envelope caused it', () => {
  const verdict = { outcome: 'HELD', reason: 'BAD_VALUE', repeat: false } as const;
  const after = (change: Partial<Delivery>) => keptAfter(kept, { ...delivery, ...change }, verdict);
  assert.deepEqual(after({}).held, { hash: 'new', reason: 'BAD_VALUE', envelope: false });
  assert.equal(after({ contact: undefined }).held?.envelope, true);
  assert.deepEqual(after({ sentAt: undefined, contact: undefined }), {
    newestSentAt: 10n,
    accepted: old,
    held: { hash: 'new', reason: 'BAD_VALUE', envelope: true },
  });
});
