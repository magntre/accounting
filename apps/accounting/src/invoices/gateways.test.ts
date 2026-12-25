import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judgeGateway, type Clearing, type Mapping } from './gateways.ts';

const mapping: Mapping = { gateway: 'card-1', currency: 'USD', code: '610' };
const account: Clearing = { id: 'a', role: 'gateway_clearing' };

const judged = (changed: Partial<Mapping> = {}, found: Clearing | undefined = account) =>
  judgeGateway({ ...mapping, ...changed }, found)?.refused.map(({ code }) => code);

test('a gateway clears a known currency into a clearing account', () => {
  assert.equal(judged(), undefined);
  assert.deepEqual(judged({ gateway: 'Card' }), ['gateway']);
  assert.deepEqual(judged({ gateway: 'x'.repeat(33) }), ['gateway']);
  assert.deepEqual(judged({ currency: 'XXX' }), ['currency']);
  assert.deepEqual(judgeGateway(mapping, undefined)?.refused.map(({ code }) => code), ['no_account']);
  assert.deepEqual(judged({}, { id: 'a', role: null }), ['not_clearing']);
  assert.deepEqual(judged({}, { id: 'a', role: 'receivable' }), ['not_clearing']);
});
