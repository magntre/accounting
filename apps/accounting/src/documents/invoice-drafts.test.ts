import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readInvoiceFields } from './invoice-drafts.ts';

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
