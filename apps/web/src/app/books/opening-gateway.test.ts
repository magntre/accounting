import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ourFile, type Balance } from './opening-file.ts';
import { asked, heldAt, split, typedHeld, typedSplit, unanswered, answeredFor, saidHeld, worthWritten, wrote, type Answer } from './opening-gateway.ts';
import { typedFile, type Typed } from './opening-typed.ts';

const money = { currency: 'NZD', decimals: 2 };
const gateways = new Set(['610']);
const balance = (code: string, debit: bigint, credit = 0n): Balance => ({ row: 2, rows: [2], code, debit, credit });
const dollars: Answer = { held: true, boxes: { USD: { amount: '100.00', worth: '166.00' } } };

test('only a gateway account with one debit balance in the home currency is asked about', () => {
  const balances = [balance('610', 28600n), balance('100', 500n)];
  assert.deepEqual(asked(balances, gateways), [balances[0]]);
  assert.deepEqual(asked([balance('610', 0n, 100n)], gateways), []);
  assert.deepEqual(asked([balance('610', 28600n, 100n)], gateways), []);
  assert.deepEqual(asked([balance('610', 28600n), balance('610', 100n)], gateways), []);
  assert.deepEqual(asked([{ ...balance('610', 16600n), abroad: { currency: 'USD', amount: 10000n } }], gateways), []);
});

test('with one currency the worth starts as the whole row, and with two it is typed', () => {
  const one: Answer = { held: true, boxes: { USD: { amount: '100' } } };
  assert.equal(worthWritten(one, 'USD', 28600n, money), '286.00');
  assert.equal(worthWritten(one, 'EUR', 28600n, money), '');
  const two: Answer = { held: true, boxes: { USD: { amount: '100' }, EUR: { amount: '20' } } };
  assert.equal(worthWritten(two, 'USD', 28600n, money), '');
  assert.equal(heldAt(two, 28600n, money).wrong, 'give what the USD was worth in NZD, above zero');
  assert.equal(worthWritten({ held: true, boxes: { USD: { amount: '100', worth: '' } } }, 'USD', 28600n, money), '');
});

test('nothing is taken until the question is answered and the amounts fit the row', () => {
  const said = (answer: Answer) => unanswered('610 Gateway', answer, 16600n, money, '31 Mar 2026');
  assert.equal(said({}), 'Say whether 610 Gateway held US dollars or euros on 31 Mar 2026.');
  assert.equal(said({ held: false }), null);
  assert.equal(said({ held: true }), '610 Gateway: say how many US dollars or euros it held.');
  assert.equal(said({ held: true, boxes: { USD: { worth: '1' } } }), '610 Gateway: give the amount of USD, above zero.');
  assert.equal(said({ held: true, boxes: { USD: { amount: '100', worth: '166.01' } } }), '610 Gateway: what they were worth comes to more than 166.00 NZD.');
  assert.equal(said(dollars), null);
  for (const amount of ['0', '-5', 'abc', '1.001']) {
    assert.equal(said({ held: true, boxes: { USD: { amount, worth: '1' } } }), '610 Gateway: give the amount of USD, above zero.', amount);
  }
  for (const worth of ['0', '-5', 'abc', '1.001']) {
    assert.equal(said({ held: true, boxes: { USD: { amount: '1', worth } } }), '610 Gateway: give what the USD was worth in NZD, above zero.', worth);
  }
});

test('a held row is sent as what is left in NZD and one row for each currency', async () => {
  const two: Answer = { held: true, boxes: { USD: { amount: '100', worth: '166.00' }, EUR: { amount: '10', worth: '19.00' } } };
  const sent = split([balance('100', 500n), balance('610', 28600n)], gateways, { 610: two }, money);
  assert.equal(await ourFile(sent, money).text(), 'code,debit,credit,currency,home_value\n"100","5.00","","",""\n"610","101.00","","",""\n"610","100.00","","USD","166.00"\n"610","10.00","","EUR","19.00"\n');
  assert.equal(sent.filter(({ code }) => code === '610').reduce((total, { debit }) => total + debit, 0n), 28600n);
  const whole = split([balance('610', 16600n)], gateways, { 610: dollars }, money);
  assert.equal(await ourFile(whole, money).text(), 'code,debit,credit,currency,home_value\n"610","100.00","","USD","166.00"\n');
  assert.deepEqual(split([balance('610', 16600n)], gateways, { 610: { ...dollars, held: false } }, money), [balance('610', 16600n)]);
});

test('typed boxes are asked about and split in the same way', () => {
  const typed: Typed = new Map([['610', { debit: '286' }]]);
  const held = typedHeld(typed, gateways, money);
  assert.deepEqual(held.map(({ code, debit }) => [code, debit]), [['610', 28600n]]);
  assert.deepEqual(typedHeld(new Map([['610', { debit: '1', credit: '2' }]]), gateways, money), []);
  const accounts = [{ code: '610', name: 'Gateway', type: 'asset' }] as Parameters<typeof typedFile>[0];
  const { codes, text } = typedFile(accounts, typed, new Map(), typedSplit(held, { 610: dollars }, money));
  assert.deepEqual(codes, ['610', '610']);
  assert.equal(text, 'code,debit,credit,currency,home_value\n"610","120.00","","",""\n"610","100.00","","USD","166.00"\n');
});

test('two answers given before the page is drawn again are both kept', () => {
  const after = [saidHeld(true), wrote('USD', { amount: '100.00' }), wrote('USD', { worth: '166.00' })].reduce((answers, change) => answeredFor(answers, '610', change), {});
  assert.deepEqual(after, { 610: { held: true, boxes: { USD: { amount: '100.00', worth: '166.00' } } } });
});
