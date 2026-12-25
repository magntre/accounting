import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judgePayAccount, type Candidate } from './accounts.ts';

const account: Candidate = { id: 'a', type: 'expense', role: null, bank: false };
const judged = (role: string, changed: Partial<Candidate> | null = {}) =>
  judgePayAccount(role, changed ? { ...account, ...changed } : undefined)?.refused.map(({ code }) => code);

test('a payroll role takes an account that is neither a bank account nor in another role', () => {
  assert.equal(judged('wages'), undefined);
  assert.equal(judged('net_pay_payable', { type: 'liability' }), undefined);
  assert.equal(judged('other_deductions_payable', { type: 'income' }), undefined);
  assert.deepEqual(judged('net_pay_payable'), ['role_type']);
  assert.deepEqual(judged('wages', { type: 'liability' }), ['role_type']);
  assert.deepEqual(judged('tax'), ['role']);
  assert.deepEqual(judged('wages', null), ['no_account']);
  assert.deepEqual(judged('wages', { role: 'payable' }), ['role_taken']);
  assert.deepEqual(judged('wages', { bank: true }), ['bank_account']);
});
