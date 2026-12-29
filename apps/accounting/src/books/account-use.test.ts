import assert from 'node:assert/strict';
import { test } from 'node:test';
import { heldBy, type Holders } from './account-use.ts';

const free: Holders = { role: null, bank: false, gateway: null, payroll: null, repeating: null, billDraft: false, invoiceDraft: false, yearEnd: false, asset: false };
const why = (held: Partial<Holders>) => heldBy({ ...free, ...held })?.refused.map(({ code, value }) => [code, value]);

test('an account stays in use while something still to be booked names it, and says what', () => {
  assert.equal(heldBy(free), undefined);
  assert.deepEqual(why({ role: 'sales' }), [['held_role', 'sales']]);
  assert.deepEqual(why({ bank: true }), [['held_bank', undefined]]);
  assert.deepEqual(why({ gateway: 'stripe' }), [['held_gateway', 'stripe']]);
  assert.deepEqual(why({ payroll: 'wages' }), [['held_payroll', 'wages']]);
  assert.deepEqual(why({ repeating: 'Example Supplies' }), [['held_repeating', 'Example Supplies']]);
  assert.deepEqual(why({ billDraft: true }), [['held_bill_draft', undefined]]);
  assert.deepEqual(why({ invoiceDraft: true }), [['held_invoice_draft', undefined]]);
  assert.deepEqual(why({ yearEnd: true }), [['held_year_end', undefined]]);
  assert.deepEqual(why({ asset: true }), [['held_asset', undefined]]);
});
