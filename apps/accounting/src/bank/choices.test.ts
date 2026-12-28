import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agreed, plainWords, proposed, shape, splitInTwo, taxByAccount } from './choices.ts';

const account = (code: string, role: string | null = null) => ({ code, role });
const row = (code: string, reason: string | null = null) => ({ code, reason });

test('the last coding proposes its one account and tax code, the tax account left aside', () => {
  const entry = [account('400'), account('820', 'tax')];
  assert.deepEqual(proposed(entry, [row('standard_purchase')]), { account: '400', tax: 'standard_purchase' });
  assert.deepEqual(proposed([account('820', 'tax')], []), { account: '820' });
  assert.deepEqual(proposed([account('400')], [row('zero_sale', 'exported')]), { account: '400', tax: 'zero_sale', reason: 'exported' });
});

test('a split coding proposes only what its parts share', () => {
  assert.deepEqual(proposed([account('400'), account('401')], []), {});
  assert.deepEqual(proposed([account('400'), account('400')], [row('standard_purchase'), row('exempt')]), { account: '400' });
});

test('the clearing and difference rows of a foreign line are not what was chosen', () => {
  const rows = [account('498', 'fx_clearing'), account('498', 'fx_clearing'), account('499', 'fx_result')];
  assert.deepEqual(proposed([account('400'), account('820', 'tax'), ...rows], [row('standard_purchase')]), { account: '400', tax: 'standard_purchase' });
  assert.deepEqual(proposed([account('820', 'tax'), ...rows], []), { account: '820' });
});

test('a coding that paid documents proposes no account, and tax still to fall due is left aside', () => {
  assert.deepEqual(proposed([account('400')], [row('standard_purchase')], true), {});
  assert.deepEqual(proposed([account('200'), account('821', 'tax_pending')], []), { account: '200' });
});

test('each account keeps the tax code of its newest coding that named no other account', () => {
  const side = (match: string, account: string, tax: string, reason: string | null = null) => ({ match, account, tax, reason, date: '2026-02-03', text: match });
  const last = taxByAccount([
    side('split', '400', 'exempt'),
    side('split', '401', 'exempt'),
    side('newer', '400', 'zero_sale', 'exported'),
    side('newer', '400', 'zero_sale', 'exported'),
    side('older', '400', 'standard_purchase'),
  ]);
  assert.deepEqual([...last], [['400', { tax: 'zero_sale', reason: 'exported', date: '2026-02-03', text: 'newer' }]]);
});

test('lines read the same once dates and long numbers are taken out', () => {
  for (const text of ['Sample Power ref 320 12/03/2026', 'SAMPLE POWER  REF 0171', 'Sample Power ref 2026-02-01', 'sample power ref 4 March']) {
    assert.equal(shape(text), 'sample power ref', text);
  }
  assert.equal(shape('Supplier 12 marine'), 'supplier 12 marine');
  assert.notEqual(shape('Invented supplier A ref 400'), shape('Invented supplier B ref 401'));
  assert.equal(shape('0001234 12/03'), '');
});

test('a month with a year or a day is a date, and a month name alone is not', () => {
  for (const text of ['RENT AUG 2026', 'Rent AUG26', 'rent sept-26', 'Rent Sept. 2026', 'rent 08/2026', 'rent 1 aug 2026', 'Rent Aug 5', 'rent aug 12']) {
    assert.equal(shape(text), 'rent', text);
  }
  for (const text of ['Sample Jan 12/03/2026', 'Sample Jan 2026-02-01']) {
    assert.equal(shape(text), 'sample jan', text);
  }
  assert.equal(shape('Rent May'), 'rent may');
  assert.equal(shape('Jan Sample'), 'jan sample');
  assert.equal(shape('Decor 26'), 'decor 26');
});

test('month names and pieces with digits are set aside, and two ordinary words have to be left', () => {
  for (const text of ['Coast Power OCT, 520', 'coast power Nov. ref2291', 'COAST POWER 12/03 A1B2', '(September) Coast Power.']) {
    assert.equal(plainWords(text), 'coast power', text);
  }
  assert.equal(plainWords('Coast Power deposit'), 'coast power deposit');
  for (const text of ['Power OCT', 'Rent A 12', 'May June 2026', 'B & Q 40']) {
    assert.equal(plainWords(text), '', text);
  }
});

test('last time is offered only when the two newest codings agree', () => {
  const rent = { account: '400', tax: 'standard_purchase' };
  assert.deepEqual(agreed([rent, { ...rent }]), rent);
  for (const two of [[rent], [rent, { ...rent, account: '401' }], [rent, { account: '400' }], [{ ...rent, reason: 'x' }, rent], [{}, {}], [rent, {}]]) {
    assert.equal(agreed(two), undefined, JSON.stringify(two));
  }
});

test('a line split in two accounts is read back with what each part took of it, and nothing else is', () => {
  const booked = (code: string, amount: string, role: string | null = null) => ({ code, amount, role });
  const row = (code: string, net: string, gross: string) => ({ code, reason: null, net, gross });
  const entry = [booked('400', '14700'), booked('820', '2205', 'tax'), booked('880', '7245')];
  const rows = [row('standard_purchase', '-14700', '-16905'), row('outside', '-7245', '-7245')];
  assert.deepEqual(splitInTwo('-24150', entry, rows), [
    { account: '400', amount: '16905', tax: 'standard_purchase' },
    { account: '880', amount: '7245', tax: 'outside' },
  ]);
  assert.deepEqual(splitInTwo('-24150', [booked('400', '16905'), booked('880', '7245')], []), [{ account: '400', amount: '16905' }, { account: '880', amount: '7245' }]);
  assert.equal(splitInTwo('-9660', [booked('400', '16905'), booked('880', '7245')], []), undefined);
  assert.equal(splitInTwo('-24150', entry, rows.slice(1)), undefined);
  assert.equal(splitInTwo('-24150', [...entry, booked('400', '1')], rows), undefined);
  assert.equal(splitInTwo('-24150', [booked('400', '16905'), booked('880', '7245', 'transfers')], []), undefined);
  assert.equal(splitInTwo('-24150', [booked('400', '16905'), booked('880', '7245', 'fx_result')], []), undefined);
  assert.equal(splitInTwo('-24150', [booked('400', '30000'), booked('880', '5850')], []), undefined);
  assert.equal(splitInTwo('-24150', entry, [row('standard_purchase', '-14600', '-16905'), rows[1]!]), undefined);
  assert.equal(splitInTwo('-24150', entry, rows, true), undefined);
  assert.deepEqual(splitInTwo('24150', entry, [{ ...rows[0]!, reason: 'export' }, rows[1]!])?.map(({ amount, reason }) => [amount, reason]), [['16905', 'export'], ['7245', undefined]]);
});
