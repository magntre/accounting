import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judgeBankAccount, type NewBankAccount } from '../bank/accounts.ts';
import { documentLineProblem } from '../documents/items.ts';
import { judgeOtherAccount } from '../documents/paid-other.ts';
import { judgeGateway } from '../invoices/gateways.ts';
import { judgePayAccount } from '../pay-runs/accounts.ts';
import { judgeRole, type Holding } from '../tax/roles.ts';
import { accountCode, notInUse } from './not-in-use.ts';
import { openedAlready } from './opening-add.ts';
import { judgeOpening } from './opening-balances.ts';

const codeOf = (answer: unknown) => (answer as { refused: { code: string }[] }).refused[0]!.code;

test('an account not in use takes no role, gateway, payroll role, bank account or document line', () => {
  const stopped: Holding = { id: 'a', code: '400', type: 'expense', role: null, bank: false, used: false, payroll: false, stopped: true };
  assert.equal(codeOf(judgeRole('sales', stopped, undefined)), 'account_stopped');
  assert.equal(judgeRole('sales', { ...stopped, role: 'sales' }, undefined), false);
  assert.equal(codeOf(judgePayAccount('wages', stopped)), 'account_stopped');
  assert.equal(codeOf(judgeGateway({ gateway: 'card', currency: 'NZD', code: '400' }, stopped)), 'account_stopped');
  const chart = { id: 'a', type: 'asset', role: null, currency: 'NZD', opened: null, shared: null, taken: false, payroll: false, used: false, stopped: true };
  const given: NewBankAccount = { code: '400', label: 'x', mapping: { skip: 0, date: { column: 'D', format: 'YYYY-MM-DD' }, amount: 'A', description: ['P'] } };
  assert.equal(judgeBankAccount(given, chart)[0]!.code, 'account_stopped');
  const problem = documentLineProblem({ ...stopped, stopped: true });
  assert.equal(problem, notInUse);
  assert.deepEqual([accountCode(problem!), accountCode('another reason')], ['account_stopped', 'account']);
});

test('an account not in use takes no payment of own money and no opening balance, first or added', () => {
  const account = { id: 'a', code: '400', name: 'x', type: 'equity', role: null, bank: false, stopped: true };
  assert.equal(codeOf(judgeOtherAccount(account)), 'account_stopped');
  const row = { row: 2, fields: { code: '400', debit: '1', credit: '' } };
  assert.equal(judgeOpening([row], [account], 'NZD').problems[0]!.code, 'account_stopped');
  const line = { account: 'a', currency: 'NZD', side: 'debit' as const, amount: 100n };
  assert.deepEqual(openedAlready([line], [account], []).map(({ code }) => code), ['account_stopped']);
});
