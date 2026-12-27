import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reportLines } from './report-lines.ts';

const { lines, defaults } = reportLines;
const byKey = new Map(lines.map((line) => [line.key, line]));

test('IR10 (March 2026): each box filled from accounts has its lines, and no total or typed box has one', () => {
  const boxes: Record<string, string> = {};
  for (const { box, key } of lines) {
    if (box) boxes[box] = boxes[box] ? `${boxes[box]} ${key}` : key;
  }
  assert.deepEqual(boxes, {
    2: 'sales',
    3: 'opening_stock',
    4: 'purchases',
    5: 'closing_stock',
    7: 'interest_received',
    8: 'dividends_received',
    9: 'rental_income',
    10: 'other_income',
    12: 'bad_debts',
    13: 'depreciation',
    14: 'insurance',
    15: 'interest_expense',
    16: 'professional_fees',
    17: 'rates',
    18: 'rental_payments',
    19: 'repairs',
    20: 'research',
    21: 'associated_remuneration',
    22: 'salaries',
    23: 'contractors',
    24: 'other_expenses',
    30: 'receivables',
    31: 'bank',
    32: 'other_current_assets tax_refundable tax_unpaid_debit current_account_asset',
    33: 'vehicles',
    34: 'plant',
    35: 'furniture',
    36: 'land',
    37: 'buildings',
    38: 'other_fixed_assets',
    39: 'intangibles',
    40: 'shares',
    41: 'term_deposits',
    42: 'other_non_current_assets',
    44: 'provisions',
    45: 'payables',
    46: 'current_loans',
    47: 'other_current_liabilities tax_payable tax_unpaid_credit current_account_liability',
    49: 'non_current_liabilities',
    51: 'equity dividends_paid drawings',
  });
});

test('IR10: boxes 56 to 58 take their movements from these lines', () => {
  const movements = lines.flatMap(({ key, movementBox }) => (movementBox ? [`${movementBox} ${key}`] : []));
  assert.deepEqual(movements.sort(), [
    '56 dividends_paid',
    '57 drawings',
    '58 current_account_asset',
    '58 current_account_liability',
  ]);
});

test('IR10: income tax expense stays outside the expense boxes', () => {
  const line = byKey.get('income_tax');
  assert.equal(line?.type, 'expense');
  assert.equal(line.box, undefined);
});

test('every account type defaults to a line of its own type', () => {
  for (const [type, key] of Object.entries(defaults)) assert.equal(byKey.get(key)?.type, type);
});

test('IR10 guide, boxes 31, 32, 46 and 47: a balance that turns moves to a line on the other side', () => {
  assert.equal(byKey.size, lines.length);
  const turns = lines.filter((line) => line.turnedKey);
  assert.deepEqual(
    turns.map(({ key, turnedKey }) => `${key} ${turnedKey}`),
    [
      'bank current_loans',
      'tax_refundable tax_payable',
      'tax_unpaid_debit tax_unpaid_credit',
      'current_account_asset current_account_liability',
      'tax_payable tax_refundable',
      'tax_unpaid_credit tax_unpaid_debit',
      'current_account_liability current_account_asset',
    ],
  );
  for (const line of turns) {
    const other = byKey.get(line.turnedKey ?? '');
    assert.equal(other?.type, line.type === 'asset' ? 'liability' : 'asset');
  }
});
