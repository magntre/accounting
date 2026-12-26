import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitting, found, options } from './find.ts';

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

const ids = (text: string, amount: bigint) => fitting(choices.documents, { amount, text }).map((each) => each.id);

test('a document fits by the amount of the line or by its whole number in the text', () => {
  assert.deepEqual(ids('Payment inv-42 thanks', -2500n), ['b', 'c']);
  assert.deepEqual(ids('INV-420', 5n), []);
  assert.deepEqual(fitting([open('d', 'A.1', '700')], { amount: 5n, text: 'AB1' }), []);
});

test('typing a code or part of a name finds the one choice it can mean', () => {
  const all = options(choices, [choices.documents[2]!], 2);
  assert.equal(all[0]!.label, 'Invoice INV-7 Kowhai Cafe, 25.00 open');
  assert.equal(found(all, ' 4000 ')?.label, '4000 Sales');
  assert.equal(found(all, 'serv')?.label, '4100 Sales of services');
  assert.equal(found(all, 'rent')?.label, '6100 Rent');
  assert.equal(found(all, 'kowhai 42')?.label, 'Invoice INV-42 Kowhai Cafe, 9.00 open');
  for (const text of ['', 'sal', 'kowhai', 'nothing', '25', 'open']) assert.equal(found(all, text), undefined, text);
});
