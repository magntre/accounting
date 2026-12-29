import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { nzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import type { StoredRun } from '../runs/read.ts';
import { elsewherePage, runPage, runsPage } from './pay-runs.ts';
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
  corrects: null,
  correction: null,
  inCorrection: false,
  calculatedBy: 'p',
  approvedBy: null,
  withoutHours: ['e2'],
  leftOut: [],
  takenIn: [],
  paid: 1,
  grossCents: '24000',
  netCents: '20000',
  changed: [],
};

const unmarked = { bornChanged: [], afterLastDay: [], marks: { paidOn: null, filedOn: null }, earlier: { paid: null, filed: null } };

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
  const shown = runPage(viewing, { run: { ...run, withoutHours: ['e2'] }, pays: paid, corrected: [], unworked: [{ employmentId: 'e2', none: true, days: [], leave: [] }], overpayments: [], employerName: 'Example Ltd', idInUse: true, notYetBooked: true, ...unmarked });
  assert.deepEqual(shown.pays.map(({ name, role, payslip }) => [name, role, payslip.net, payslip.deductions.length]), [['Mere', 'Cook', nzd(20000n), 1], ['Tama', 'Cook', nzd(20000n), 1]]);
  assert.equal(shown.employerName, 'Example Ltd');
  const ended = runPage(viewing, { run, pays: paid, corrected: [], unworked: [], overpayments: [], employerName: null, idInUse: false, notYetBooked: false, ...unmarked, afterLastDay: [{ employmentId: 'e3', lastDay: '2027-03-03' }] });
  assert.deepEqual(ended.afterLastDay.map(({ employmentId, name, lastDay }) => [employmentId, name, lastDay]), [['e3', 'Tama', '2027-03-03']]);
  const reborn = runPage(viewing, { run, pays: paid, corrected: [], unworked: [], overpayments: [], employerName: null, idInUse: false, notYetBooked: false, ...unmarked, bornChanged: ['e3'] });
  assert.deepEqual(reborn.bornChanged.map(({ name }) => name), ['Tama']);
  assert.deepEqual(shown.unworked.map(({ employmentId, none, days, leave }) => ({ employmentId, none, days, leave })), [{ employmentId: 'e2', none: true, days: [], leave: [] }]);
  assert.deepEqual([shown.idInUse, shown.notYetBooked], [true, true]);
  assert.deepEqual([shown.marks, shown.earlier, shown.today], [unmarked.marks, unmarked.earlier, viewing.today]);
  assert.deepEqual(shown.pays.map(({ notices, withoutOvertime }) => [notices, withoutOvertime]), [[[], []], [[], []]]);
  const noted = runPage(viewing, { run, pays: [{ ...paid[0]!, pay: { ...pay, withoutOvertime: ['2027-03-04'], notices: ['a notice'] } as never }], corrected: [], unworked: [], overpayments: [], employerName: 'Example Ltd', idInUse: false, notYetBooked: false, ...unmarked });
  assert.deepEqual([noted.pays[0]!.withoutOvertime, noted.pays[0]!.notices], [['2027-03-04'], ['a notice']]);
  assert.deepEqual(shown.withoutHours.map(({ name, role }) => [name, role]), [['Mere', 'Baker']]);
});

test('a run names who is not in it, on the list and on its page, and who a later one took in', () => {
  const leftOut = [{ employmentId: 'e2', reason: 'E1 as Baker: is not paid by the hour', note: null, recorded: false }];
  const [listed] = runsPage(viewing, { runs: [{ ...run, leftOut }], next: null }).runs;
  assert.deepEqual(listed!.leftOut.map(({ name, role, note }) => [name, role, note]), [['Mere', 'Baker', null]]);
  assert.equal(listed!.leftOut[0]!.paidElsewhere, false);
  const elsewhere = [{ employmentId: 'e2', reason: 'was paid for this period another way', note: null, recorded: false }];
  assert.equal(runsPage(viewing, { runs: [{ ...run, leftOut: elsewhere }], next: null }).runs[0]!.leftOut[0]!.paidElsewhere, true);
  const shown = runPage(viewing, { run: { ...run, replaces: 'a', takenIn: ['e3'] }, pays: [], corrected: [], unworked: [], overpayments: [], employerName: null, idInUse: false, notYetBooked: false, ...unmarked });
  assert.deepEqual(shown.takenIn.map(({ name }) => name), ['Tama']);
});

test('a correction shows for each person what differs from the run it corrects', () => {
  const amounts = (gross: bigint, paye: bigint, net: bigint) => ({
    gross: nzd(gross), paye: nzd(paye), studentLoan: nzd(0n), kiwisaverEmployee: nzd(0n), deductions: [], net: nzd(net), lines: [], notices: [],
  });
  const one = (employmentId: string, pay: unknown) => ({ employmentId, pay: pay as never, alternativeDates: [] });
  const before = [one('e1', amounts(24000n, 4000n, 20000n)), one('e2', amounts(24000n, 4000n, 20000n))];
  const saving = { ...amounts(19000n, 3000n, 16000n), studentLoan: nzd(300n), kiwisaverEmployee: nzd(200n), deductions: [{ name: 'Union', amount: nzd(100n) }] };
  const now = [one('e1', saving), one('e2', amounts(24000n, 4000n, 20000n)), one('e3', amounts(1000n, 100n, 900n))];
  const read = { run: { ...run, replaces: 'a', corrects: 'a' }, pays: now, corrected: before, unworked: [], overpayments: [], employerName: null, idInUse: false, notYetBooked: false, ...unmarked };
  const shown = runPage(viewing, read).differences!;
  assert.deepEqual(shown.map(({ name, gross, paye, kiwisaver, other, net }) => [name, gross.minor, paye.minor, kiwisaver.minor, other.minor, net.minor]), [['Mere', -5000n, -1000n, 200n, 400n, -4000n], ['Tama', 1000n, 100n, 0n, 0n, 900n]]);
  assert.equal(runPage(viewing, { ...read, run }).differences, null);
  const asked = runPage(viewing, read).overpaid;
  assert.deepEqual(asked.map(({ name, over, answer }) => [name, over, answer]), [['Mere', nzd(4000n), null]]);
  const approvedRead = { ...read, run: { ...read.run, approvedBy: 'o' } };
  assert.deepEqual(runPage(viewing, approvedRead).overpaid, []);
  const answered = runPage(viewing, { ...approvedRead, overpayments: [{ employmentId: 'e1', answer: 'neither', overCents: 4000n }] }).overpaid;
  assert.deepEqual(answered.map(({ answer, over }) => [answer, over]), [['neither', nzd(4000n)]]);
});

test('a run whose records changed names whom and what', () => {
  const changed = [
    { employmentId: 'e3', hours: false, leave: false, rate: true, added: false },
    { employmentId: 'e1', hours: true, leave: true, rate: false, added: false },
  ];
  const [shown] = runsPage(viewing, { runs: [{ ...run, changed }], next: null }).runs;
  assert.deepEqual(shown!.changed.map(({ name, what }) => [name, what]), [['Mere', ['hours', 'leave']], ['Tama', ['pay rate']]]);
});

test('what is on record for a left-out period is shown with the name, and only someone who may run pay is offered it', () => {
  const lines = [{ kind: 'time-worked' as const, amountCents: 24_000n, contractual: true, regular: true }];
  const shown = elsewherePage(viewing, {
    employmentId: 'e2', from: day('2027-03-01'), to: day('2027-03-07'), today: viewing.today, holidays: [], onRecord: [],
    current: { id: 'c', record: { paidOn: day('2027-03-10'), lines, days: [], leave: [], publicHolidays: [] } },
  });
  assert.deepEqual([shown.name, shown.role, shown.current?.record?.lines[0]?.amount], ['Mere', 'Baker', nzd(24_000n)]);
  const read = { run, pays: [], corrected: [], unworked: [], overpayments: [], employerName: null, idInUse: false, notYetBooked: false, ...unmarked };
  assert.equal(runPage(viewing, read).mayRecord, true);
  assert.equal(runPage({ ...viewing, viewer: { user: 'c', role: 'clerk' } }, read).mayRecord, false);
});
