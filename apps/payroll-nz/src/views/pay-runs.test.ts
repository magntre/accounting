import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { nzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import type { StoredRun } from '../runs/read.ts';
import { runPage, runsPage } from './pay-runs.ts';
import type { Viewing } from './shared.ts';

const day = parseDate;
const cook = { id: 'e1', employee: 'E1', name: 'Mere', role: 'Cook', starts: day('2027-01-11'), ends: null };
const viewing: Viewing = {
  viewer: { user: 'o', role: 'owner' },
  today: day('2027-03-15'),
  switchesOn: undefined,
  employments: [cook, { ...cook, id: 'e2', role: 'Baker' }, { ...cook, id: 'e3', name: 'Tama' }],
  names: new Map([['o', 'Ari'], ['p', 'Hana']]),
  othersMayApprove: true,
};
const run: StoredRun = {
  id: 'r',
  frequency: 'weekly',
  from: day('2027-03-01'),
  to: day('2027-03-07'),
  payDate: day('2027-03-10'),
  replaces: null,
  replaced: false,
  calculatedBy: 'p',
  approvedBy: null,
  withoutHours: ['e2'],
  paid: 1,
  grossCents: '24000',
  netCents: '20000',
  changed: [],
};

test('a run waiting for another owner is offered for approval, a replaced or own one is not', () => {
  const [waiting, own, replaced, approved] = runsPage(viewing, {
    runs: [run, { ...run, calculatedBy: 'o' }, { ...run, replaced: true }, { ...run, approvedBy: 'o' }],
    next: null,
  }).runs;
  assert.deepEqual([waiting, own, replaced, approved].map((one) => one!.mayApprove), [true, false, false, false]);
  assert.deepEqual([waiting!.calculatedBy, approved!.approvedBy, waiting!.gross, waiting!.net], ['Hana', 'Ari', nzd(24000n), nzd(20000n)]);
});

test('a run names whom it pays and whom it leaves out', () => {
  const none = nzd(0n);
  const pay = {
    payDate: run.payDate,
    period: { from: run.from, to: run.to },
    lines: [],
    gross: nzd(24000n),
    paye: nzd(4000n),
    studentLoan: none,
    kiwisaverEmployee: none,
    deductions: [],
    net: nzd(20000n),
    kiwisaverEmployer: none,
    esct: none,
    notices: [],
  };
  const paid = ['e3', 'e1'].map((employmentId) => ({ employmentId, pay: pay as never, alternativeDates: ['2027-03-26'] }));
  const shown = runPage(viewing, { run: { ...run, withoutHours: ['e2'] }, pays: paid, employerName: 'Example Ltd', idInUse: true });
  assert.deepEqual(shown.pays.map(({ name, role, payslip }) => [name, role, payslip.net, payslip.deductions.length]), [['Mere', 'Cook', nzd(20000n), 1], ['Tama', 'Cook', nzd(20000n), 1]]);
  assert.equal(shown.employerName, 'Example Ltd');
  assert.equal(shown.idInUse, true);
  assert.deepEqual(shown.pays.map(({ notices, withoutOvertime }) => [notices, withoutOvertime]), [[[], []], [[], []]]);
  const noted = runPage(viewing, { run, pays: [{ ...paid[0]!, pay: { ...pay, withoutOvertime: ['2027-03-04'], notices: ['a notice'] } as never }], employerName: 'Example Ltd', idInUse: false });
  assert.deepEqual([noted.pays[0]!.withoutOvertime, noted.pays[0]!.notices], [['2027-03-04'], ['a notice']]);
  assert.deepEqual(shown.withoutHours.map(({ name, role }) => [name, role]), [['Mere', 'Baker']]);
});

test('a run whose records changed names whom and what', () => {
  const changed = [
    { employmentId: 'e3', hours: false, leave: false, rate: true, added: false },
    { employmentId: 'e1', hours: true, leave: true, rate: false, added: false },
  ];
  const [shown] = runsPage(viewing, { runs: [{ ...run, changed }], next: null }).runs;
  assert.deepEqual(shown!.changed.map(({ name, what }) => [name, what]), [['Mere', ['hours', 'leave']], ['Tama', ['pay rate']]]);
});
