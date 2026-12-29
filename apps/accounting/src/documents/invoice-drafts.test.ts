import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readInvoiceFields } from './invoice-drafts.ts';

test('the day money was first received is kept only when it is given', () => {
  assert.equal(readInvoiceFields({ moneyFrom: '2026-05-20' })!.moneyFrom, '2026-05-20');
  assert.ok(!('moneyFrom' in readInvoiceFields({ moneyFrom: null })!));
  assert.equal(readInvoiceFields({ moneyFrom: '20 May' }), undefined);
});

test('an invoice draft keeps what it was given and nothing else', () => {
  const line = { description: 'An example service', account: '200', amount: '11500', taxCode: 'standard_sale', tax: '1500' };
  const given = { customer: 'Example Customer', number: 'INV-1', supplier: 'x', tenant: 'x', lines: [line] };
  assert.deepEqual(readInvoiceFields(given), {
    customer: 'Example Customer',
    date: null,
    dueDate: null,
    currency: null,
    reference: null,
    note: null,
    lines: [line],
  });
});

test('a line of an invoice draft keeps why it is zero-rated, and nothing when it gives no reason', () => {
  const lines = (line: object) => readInvoiceFields({ lines: [line] })?.lines;
  assert.equal(lines({ taxReason: 'exported_goods' })![0]!.taxReason, 'exported_goods');
  assert.ok(!('taxReason' in lines({ taxReason: null })![0]!));
  assert.equal(lines({ taxReason: 'Exported goods' }), undefined);
  assert.deepEqual([40, 41].map((length) => lines({ taxReason: 'a'.repeat(length) }) !== undefined), [true, false]);
});

test('an invoice draft with a field out of shape is not read', () => {
  for (const given of [
    null,
    [],
    { customer: '' },
    { customer: 'a'.repeat(201) },
    { date: '2027-02-29' },
    { currency: 'nzd' },
    { lines: {} },
    { lines: [{ amount: '115.00' }] },
    { lines: Array.from({ length: 101 }, () => ({})) },
  ])
    assert.equal(readInvoiceFields(given), undefined, JSON.stringify(given));
});
