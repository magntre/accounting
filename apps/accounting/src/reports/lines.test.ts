import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reportLines } from '../countries/nz/report-lines.ts';
import { placed, type Placed } from './lines.ts';

const account = (name: string, type: string, more: Partial<Placed> = {}) => ({ name, type, role: null, bank: false, reportLine: null, ...more });

const found = (name: string, type: string, more?: Partial<Placed>) => {
  const { line, chosen, given, suggested } = placed(account(name, type, more), reportLines);
  return [line, chosen, given, suggested];
};

test('an account with no line is counted in the usual one, and its name may suggest another', () => {
  assert.deepEqual(found('Public liability insurance', 'expense'), ['other_expenses', false, false, 'insurance']);
  assert.deepEqual(found('Accumulated depreciation, vehicles', 'asset'), ['other_current_assets', false, false, 'vehicles']);
  assert.deepEqual(found('Interest', 'income'), ['sales', false, false, 'interest_received']);
  assert.deepEqual(found('Interest', 'expense'), ['other_expenses', false, false, 'interest_expense']);
  assert.deepEqual(found('Shareholder salaries', 'expense'), ['other_expenses', false, false, 'associated_remuneration']);
  assert.deepEqual(found('Sundries', 'expense'), ['other_expenses', false, false, null]);
  assert.deepEqual(found('Everyday cheque', 'asset'), ['other_current_assets', false, false, 'bank']);
  assert.deepEqual(found('Savings', 'asset'), ['other_current_assets', false, false, 'bank']);
  assert.deepEqual(found('Term deposit savings', 'asset'), ['other_current_assets', false, false, 'term_deposits']);
  assert.deepEqual(found('Bank fees', 'expense'), ['other_expenses', false, false, null]);
});

test('a chosen line and one that comes from what the account is are not suggested over', () => {
  assert.deepEqual(found('Insurance', 'expense', { reportLine: 'other_expenses' }), ['other_expenses', true, false, null]);
  assert.deepEqual(found('Car account', 'asset', { bank: true }), ['bank', false, true, null]);
  assert.deepEqual(found('Trade debtors', 'asset', { role: 'receivable' }), ['receivables', false, true, null]);
  assert.deepEqual(found('Plant hire clearing', 'asset', { role: 'gateway_clearing' }), ['other_current_assets', false, false, 'plant']);
});

test('every hint names a line of the country', () => {
  const keys = new Set(reportLines.lines.map(({ key }) => key));
  assert.deepEqual(reportLines.hints.filter(([key]) => !keys.has(key)), []);
});
