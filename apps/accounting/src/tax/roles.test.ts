import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judgeRole, type Holding } from './roles.ts';

const account: Holding = { id: 'a', code: '800', type: 'liability', role: null, bank: false, used: false, payroll: false };
const holder: Holding = { ...account, id: 'b', code: '820', role: 'tax' };

const judged = (role: string, changed: Partial<Holding> | null = {}, held?: Partial<Holding>) => {
  const result = judgeRole(role, changed ? { ...account, ...changed } : undefined, held && { ...holder, ...held });
  return typeof result === 'boolean' ? result : result.refused.map(({ code }) => code);
};

test('a role goes to a fitting account and leaves a holder only while that has no postings', () => {
  assert.equal(judged('tax'), true);
  assert.equal(judged('tax', { type: 'asset', used: true }), true);
  assert.equal(judged('tax', {}, {}), true);
  assert.equal(judged('tax', { id: 'b', role: 'tax' }, { used: true }), false);
  assert.deepEqual(judged('tax', {}, { used: true }), ['role_used']);
  assert.deepEqual(judged('tax', null), ['no_account']);
  assert.equal(judged('fx_clearing'), true);
  assert.equal(judged('fx_clearing', { type: 'asset' }), true);
  assert.deepEqual(judged('fx_result'), ['role_type']);
  assert.equal(judged('fx_result', { type: 'expense' }), true);
  assert.equal(judged('fx_result', { type: 'income' }), true);
  assert.deepEqual(judged('fx_clearing', { type: 'income' }), ['role_type']);
  assert.deepEqual(judged('fx_clearing', { type: 'asset', used: true }), ['account_used']);
  assert.deepEqual(judged('opening_balances'), ['role']);
  assert.deepEqual(judged('toString'), ['role']);
  assert.deepEqual(judged('payable', { role: 'tax' }), ['role_taken']);
  assert.deepEqual(judged('receivable', { type: 'asset', bank: true }), ['bank_account']);
  assert.deepEqual(judged('receivable'), ['role_type']);
  assert.deepEqual(judged('tax', { payroll: true }), ['payroll_account']);
  assert.deepEqual(judged('payable', { type: 'asset' }), ['role_type']);
  assert.deepEqual(judged('tax', { type: 'income' }), ['role_type']);
  assert.equal(judged('tax_rounding', { type: 'expense' }), true);
  assert.equal(judged('tax_rounding', { type: 'income' }), true);
  assert.deepEqual(judged('tax_rounding'), ['role_type']);
  assert.equal(judged('gateway_clearing', { type: 'asset' }), true);
  assert.equal(judged('gateway_clearing', { type: 'asset', role: 'gateway_clearing' }), false);
  assert.deepEqual(judged('gateway_clearing'), ['role_type']);
});
