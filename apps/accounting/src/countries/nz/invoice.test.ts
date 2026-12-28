import assert from 'node:assert/strict';
import { test } from 'node:test';

import { creditMustShow, invoiceMustShow } from './invoice.ts';

const nzd = (minor: bigint) => ({ minor, currency: 'NZD' });
const always = ['seller_name', 'date', 'supplied', 'amount'];
const overTwoHundred = [...always, 'seller_tax_number', 'tax_shown'];
const overOneThousand = [...overTwoHundred, 'buyer_name', 'buyer_contact'];

test('a registered seller shows more above $200 and again above $1,000', () => {
  assert.deepEqual(invoiceMustShow(nzd(200_00n), true), always);
  assert.deepEqual(invoiceMustShow(nzd(200_01n), true), overTwoHundred);
  assert.deepEqual(invoiceMustShow(nzd(1_000_00n), true), overTwoHundred);
  assert.deepEqual(invoiceMustShow(nzd(1_000_01n), true), overOneThousand);
});

test('a seller not registered for GST shows no GST number and no GST, whatever the total', () => {
  assert.deepEqual(invoiceMustShow(nzd(5_000_00n), false), always);
});

test('an invoice in another currency is refused by name', () => {
  for (const registered of [true, false]) {
    assert.deepEqual(invoiceMustShow({ minor: 100n, currency: 'EUR' }, registered), {
      refused: [{ code: 'not-built', message: 'an invoice in EUR is not built yet' }],
      more: 0,
    });
  }
});

test('a credit note names what it corrects, and the GST change only when registered', () => {
  const unregistered = ['seller_name', 'date', 'corrects', 'correction'];
  assert.deepEqual(creditMustShow(false), unregistered);
  assert.deepEqual(creditMustShow(true), [...unregistered, 'seller_tax_number', 'tax_change']);
});
