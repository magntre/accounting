import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CalculatedPay } from '../../../../libs/payroll-nz/src/nz/calc/pay-run.ts';
import { nzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import { answerOf, linesOf, postingOf } from './posting.ts';

const pay = {
  payDate: '2027-01-08',
  gross: nzd(100000n),
  paye: nzd(14000n),
  studentLoan: nzd(1200n),
  kiwisaverEmployee: nzd(3500n),
  kiwisaverEmployer: nzd(3500n),
  esct: nzd(613n),
  deductions: [{ name: 'union', amount: nzd(500n) }],
  net: nzd(80800n),
} as unknown as CalculatedPay;

test('a posting carries totals by the roles of the contract, and nothing about a person', () => {
  assert.deepEqual(postingOf({ id: 'b', payDate: '2027-01-08', from: '2026-12-21', to: '2027-01-03' }, linesOf('b', [pay, pay]), 'a'), {
    id: 'b',
    pay_date: '2027-01-08',
    period_from: '2026-12-21',
    period_to: '2027-01-03',
    currency: 'NZD',
    replaces: 'a',
    lines: [
      { role: 'ROLE_WAGES', amount: '200000' },
      { role: 'ROLE_EMPLOYER_RETIREMENT', amount: '7000' },
      { role: 'ROLE_TAX_PAYABLE', amount: '28000' },
      { role: 'ROLE_STUDENT_LOAN_PAYABLE', amount: '2400' },
      { role: 'ROLE_RETIREMENT_PAYABLE', amount: '12774' },
      { role: 'ROLE_EMPLOYER_CONTRIBUTION_TAX_PAYABLE', amount: '1226' },
      { role: 'ROLE_OTHER_DEDUCTIONS_PAYABLE', amount: '1000' },
      { role: 'ROLE_NET_PAY_PAYABLE', amount: '161600' },
    ],
  });
  assert.equal('replaces' in postingOf({ id: 'a', payDate: '2027-01-08', from: '2026-12-21', to: '2027-01-03' }, linesOf('a', [pay])), false);
});

test('an answer keeps the dates it names, and a state that is not known counts as saved', () => {
  assert.deepEqual(
    answerOf({ state: 'POSTING_STATE_BOOKED', reason: '', booked_date: '2027-02-01', reversal_date: '2027-02-01' }),
    { state: 'BOOKED', reason: '', bookedDate: '2027-02-01', reversalDate: '2027-02-01' },
  );
  assert.deepEqual(answerOf({ state: 'POSTING_STATE_HELD', reason: 'UNMAPPED_ROLE', booked_date: '' }), {
    state: 'HELD',
    reason: 'UNMAPPED_ROLE',
  });
  for (const state of ['POSTING_STATE_LATER', 'POSTING_STATE_NOT_SAVED', undefined]) {
    assert.equal(answerOf({ state }).state, 'SAVED');
  }
});
