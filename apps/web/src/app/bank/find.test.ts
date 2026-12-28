import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitting, found, options, payWords } from './find.ts';

const open = (id: string, number: string, amount: string) => ({
  id,
  kind: 'invoice' as const,
  number,
  party: 'Kowhai Cafe',
  date: '2026-03-01',
  outstanding: { amount, currency: 'NZD' },
});

const account = (code: string, name: string) => ({ code, name, type: 'income' as const, role: null });

const choices = {
  registered: true,
  taxCodes: [],
  accounts: [account('4000', 'Sales'), account('4100', 'Sales of services'), account('6100', 'Rent')],
  documents: [open('a', 'INV-4', '100'), open('b', 'INV-42', '900'), open('c', 'INV-7', '2500')],
  last: null,
};

const ids = (text: string, amount: bigint) => fitting(choices, { amount, text }).map((each) => each.id);

test('a document fits by the amount of the line or by its whole number in the text', () => {
  assert.deepEqual(ids('Payment inv-42 thanks', -2500n), ['b', 'c']);
  assert.deepEqual(ids('INV-420', 5n), []);
  assert.deepEqual(fitting({ ...choices, documents: [open('d', 'A.1', '700')] }, { amount: 5n, text: 'AB1' }), []);
});

test('typing a code or part of a name finds the one choice it can mean', () => {
  const all = options(choices, [choices.documents[2]!], { amount: 2500n, decimals: 2 });
  assert.equal(all[0]!.label, 'Invoice INV-7 Kowhai Cafe, 25.00 open');
  assert.equal(found(all, ' 4000 ')?.label, '4000 Sales');
  assert.equal(found(all, 'serv')?.label, '4100 Sales of services');
  assert.equal(found(all, 'rent')?.label, '6100 Rent');
  assert.equal(found(all, 'kowhai 42')?.label, 'Invoice INV-42 Kowhai Cafe, 9.00 open');
  for (const text of ['', 'sal', 'kowhai', 'nothing', '25', 'open']) assert.equal(found(all, text), undefined, text);
});

test('a document in another currency is named with it, and fits by its number only', () => {
  const abroad = { ...open('u', 'US-9', '10000'), kind: 'bill' as const, outstanding: { amount: '10000', currency: 'USD' } };
  const both = { ...choices, foreignDocuments: [abroad] };
  assert.deepEqual(fitting(both, { amount: -10000n, text: 'Transfer' }), []);
  assert.deepEqual(fitting(both, { amount: -16500n, text: 'Card US-9' }), [abroad]);
  const all = options(both, [], { amount: -16500n, decimals: 2 });
  assert.equal(found(all, 'US-9')?.label, 'Bill US-9 Kowhai Cafe, 100.00 USD open');
  assert.deepEqual(found(all, 'US-9')?.pays, { document: 'u', currency: 'USD' });
});

test('money to give back is named so, not open', () => {
  const bill = { ...open('d', 'B-4', '900'), kind: 'bill' as const };
  const both = { ...choices, documents: [choices.documents[2]!, bill] };
  const labels = (amount: bigint) => options(both, [], { amount, decimals: 2 }).slice(0, 2).map(({ label }) => label);
  assert.deepEqual(labels(-2500n), ['Invoice INV-7 Kowhai Cafe, 25.00 to refund', 'Bill B-4 Kowhai Cafe, 9.00 open']);
  assert.deepEqual(labels(900n), ['Invoice INV-7 Kowhai Cafe, 25.00 open', 'Bill B-4 Kowhai Cafe, 9.00 due back to you']);
});

test('the button on a line that one document fits says what it will do', () => {
  assert.deepEqual(
    [payWords('bill', -1n), payWords('invoice', 1n), payWords('invoice', -1n), payWords('bill', 1n)],
    ['Pay this bill', 'Match this invoice', 'Refund this invoice', 'Match this bill'],
  );
});
