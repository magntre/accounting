import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../run/dates.ts';
import { nzd } from '../../run/money.ts';
import { journalOf } from './journal.ts';
import { calculatePay, extraPayTaxedAtLowestRate, type Earning, type LeaveKind, type PayRun } from './pay-run.ts';
import type { RefusalCode } from '../refusals.ts';
import { payslipOf } from './payslip.ts';
import { parseTaxCode } from './tax-code.ts';

const time = (minutes: bigint, rate: bigint, workedOn = '2027-03-22', name = 'Ordinary'): Earning => ({
  kind: 'time',
  name,
  workedOn: parseDate(workedOn),
  minutes,
  rate: nzd(rate),
});

const week: PayRun = {
  payDate: parseDate('2027-04-01'),
  calculatedOn: parseDate('2027-03-31'),
  period: { from: parseDate('2027-03-22'), to: parseDate('2027-03-28') },
  frequency: 'weekly',
  taxCode: parseTaxCode('M'),
  bornOn: parseDate('1990-05-05'),
  minimumWage: 'adult',
  payFixedBy: 'hour-or-piece',
  earnings: [time(1800n, 3000n), { kind: 'other-pay', name: 'Allowance', amount: nzd(2628n), minutes: 'not-wages' }],
  endsEmployment: false,
  earlierPays: [],
  kiwisaver: { membership: 'member', notices: [], employerUsesReducedRate: false, contribution: 'on-top-of-pay' },
  esct: { thresholdAmount: nzd(4_800_000n), pastEmployee: false },
  deductions: [],
};

const cents = (pay: ReturnType<typeof calculatePay>) => ({
  gross: pay.gross.minor,
  paye: pay.paye.minor,
  studentLoan: pay.studentLoan.minor,
  employee: pay.kiwisaverEmployee.minor,
  net: pay.net.minor,
  employer: pay.kiwisaverEmployer.minor,
  esct: pay.esct.minor,
});

test('an $800 pay for someone who is not a member has no KiwiSaver either way, and no ESCT', () => {
  const earnings: Earning[] = [{ kind: 'other-pay', name: 'Wages', amount: nzd(80_000n), minutes: 1800n }];
  const pay = calculatePay({ ...week, earnings, kiwisaver: { ...week.kiwisaver, membership: 'not-a-member' } });
  assert.deepEqual([pay.kiwisaverEmployee.minor, pay.kiwisaverEmployer.minor, pay.esct.minor], [0n, 0n, 0n]);
  assert.equal(pay.net.minor, 80_000n - pay.paye.minor);
});

test('gross to net: PAYE from CASE V0.8 section 3.1, pages 4-5, weekly 926.28 on code M', () => {
  const pay = calculatePay(week);
  assert.deepEqual(cents(pay), {
    gross: 92_628n,
    paye: 15_804n,
    studentLoan: 0n,
    employee: 3_241n,
    net: 73_583n,
    employer: 3_241n,
    esct: 560n,
  });
  assert.deepEqual(pay.rules.map(({ status }) => status), ['draft', 'final']);
});

test('the journal holds totals by role for the run, and balances', () => {
  const journal = journalOf('run-1', [calculatePay(week)]);
  assert.deepEqual(journal, {
    sourceId: 'run-1',
    date: '2027-04-01',
    currency: 'NZD',
    lines: [
      { role: 'wages', side: 'debit', minor: 92_628n },
      { role: 'employer-kiwisaver', side: 'debit', minor: 3_241n },
      { role: 'paye-payable', side: 'credit', minor: 15_804n },
      { role: 'kiwisaver-payable', side: 'credit', minor: 5_922n },
      { role: 'esct-payable', side: 'credit', minor: 560n },
      { role: 'net-pay-payable', side: 'credit', minor: 73_583n },
    ],
  });
  const twice = journalOf('run-1', [calculatePay(week), calculatePay(week)]);
  assert.deepEqual(twice.lines, journal.lines.map((line) => ({ ...line, minor: line.minor * 2n })));
  const two = journalOf('run-2', [
    calculatePay(week),
    calculatePay({
      ...week,
      taxCode: parseTaxCode('S SL'),
      deductions: [{ name: 'Union fee', amount: nzd(1_000n), authority: 'written-consent' }],
    }),
  ]);
  const side = (wanted: string) => two.lines.filter(({ side }) => side === wanted).reduce((sum, { minor }) => sum + minor, 0n);
  assert.equal(side('debit'), side('credit'));
  assert.ok(two.lines.some(({ role, minor }) => role === 'other-deductions-payable' && minor === 1_000n));
  assert.ok(two.lines.some(({ role }) => role === 'student-loan-payable'));
});

test('a journal is one run with one pay date', () => {
  assert.throws(() => journalOf('run-1', []), /one run/);
  const later = calculatePay({ ...week, payDate: parseDate('2027-04-02') });
  assert.throws(() => journalOf('run-1', [calculatePay(week), later]), /same pay date/);
});

test('time is summed for each name and rate and rounded up to the cent once', () => {
  const pay = calculatePay({
    ...week,
    earnings: [time(20n, 2_500n), time(20n, 2_500n, '2027-03-23'), time(60n, 3_750n, '2027-03-23', 'Overtime')],
  });
  assert.deepEqual(
    pay.lines.map((line) => [line.kind === 'time' && line.name, line.kind === 'time' && line.minutes, line.amount.minor]),
    [
      ['Ordinary', 40n, 1_667n],
      ['Overtime', 60n, 3_750n],
    ],
  );
  assert.equal(pay.gross.minor, 5_417n);
});

test('the same name at two rates stays two lines, and the first and last days of the period count', () => {
  const pay = calculatePay({ ...week, earnings: [time(60n, 3_000n, '2027-03-22'), time(60n, 2_500n, '2027-03-28')] });
  assert.deepEqual(pay.lines.map(({ amount }) => amount.minor), [3_000n, 2_500n]);
});

test('an extra pay is taxed as one, beside the pay it is paid with', () => {
  const earlierPays = ['2027-03-11', '2027-03-18', '2027-03-25'].map((paidOn) => ({ paidOn: parseDate(paidOn), gross: nzd(92_628n) }));
  const bonus: Earning = { kind: 'extra', name: 'Bonus', amount: nzd(100_000n) };
  const pay = calculatePay({ ...week, earlierPays, earnings: [...week.earnings, bonus] });
  assert.equal(pay.gross.minor, 192_628n);
  assert.equal(pay.paye.minor, 15_804n + 19_330n);
  assert.equal(pay.kiwisaverEmployee.minor, 6_741n);
  const alone = calculatePay({ ...week, earlierPays, earnings: [bonus] });
  assert.equal(alone.gross.minor, 100_000n);
  assert.equal(alone.paye.minor, 19_330n);
  const sameDay = [...earlierPays, { paidOn: week.payDate, gross: nzd(92_628n) }];
  assert.throws(() => calculatePay({ ...week, earlierPays: sameDay, earnings: [...week.earnings, bonus] }), /leave this pay out/);
  assert.equal(calculatePay({ ...week, earlierPays: sameDay, earnings: [bonus] }).paye.minor, 19_330n);
  const borrower = { ...week, earlierPays, taxCode: parseTaxCode('M SL') };
  assert.throws(() => calculatePay({ ...borrower, earnings: [bonus] }), { code: 'student-loan-on-extra-pay-alone' });
  assert.equal(calculatePay({ ...borrower, earnings: [...week.earnings, bonus] }).studentLoan.minor, 17_544n);
});

test('a final pay annualises the last two pays for its extra pay', () => {
  const earlierPays = [
    { paidOn: parseDate('2027-03-11'), gross: nzd(300_000n) },
    { paidOn: parseDate('2027-03-18'), gross: nzd(92_628n) },
    { paidOn: parseDate('2027-03-25'), gross: nzd(92_628n) },
  ];
  const paye = (endsEmployment: boolean) =>
    calculatePay({ ...week, earlierPays, endsEmployment, earnings: [{ kind: 'extra', name: 'Lump sum', amount: nzd(100_000n) }] }).paye.minor;
  assert.equal(paye(true), 19_330n);
  assert.equal(paye(false), 31_830n);
});

test('a payslip carries the pay, its deductions and what the employer adds', () => {
  const bonus: Earning = { kind: 'extra', name: 'Bonus', amount: nzd(100_000n) };
  const earlierPays = [{ paidOn: parseDate('2027-03-25'), gross: nzd(92_628n) }];
  const pay = calculatePay({ ...week, earlierPays, taxCode: parseTaxCode('M SL'), earnings: [...week.earnings, bonus] });
  assert.deepEqual(payslipOf(pay), {
    payDate: week.payDate,
    period: week.period,
    earnings: [
      { name: 'Ordinary', minutes: 1800n, rate: nzd(3_000n), amount: nzd(90_000n) },
      { name: 'Allowance', amount: nzd(2_628n) },
      { name: 'Bonus', amount: nzd(100_000n) },
    ],
    gross: nzd(192_628n),
    deductions: [
      { name: 'PAYE', amount: nzd(35_134n) },
      { name: 'Student loan', amount: nzd(17_544n) },
      { name: 'KiwiSaver', amount: nzd(6_741n) },
    ],
    net: nzd(133_209n),
    employer: { kiwisaver: nzd(6_741n), esct: nzd(1_172n) },
  });
});

test('a payslip names sick, bereavement and family violence leave alike, and leaves out empty deductions', () => {
  const pay = calculatePay({
    ...week,
    earnings: [
      time(60n, 3_000n),
      { kind: 'leave', leave: 'family-violence', amount: nzd(24_000n), minutes: 480n },
      { kind: 'leave', leave: 'sick', amount: nzd(24_000n), minutes: 480n },
    ],
  });
  const slip = payslipOf(pay);
  assert.deepEqual(slip.earnings, [
    { name: 'Ordinary', minutes: 60n, rate: nzd(3_000n), amount: nzd(3_000n) },
    { name: 'Paid leave', amount: nzd(24_000n) },
    { name: 'Paid leave', amount: nzd(24_000n) },
  ]);
  assert.deepEqual(slip.deductions.map(({ name }) => name), ['PAYE', 'KiwiSaver']);
  assert.doesNotMatch(JSON.stringify(slip, (_, value) => (typeof value === 'bigint' ? String(value) : value)), /violence|sick|bereave/i);
});

test('a payslip says the day a line of leave was worked out as at', () => {
  const asAt = parseDate('2026-06-25');
  const slip = payslipOf(calculatePay({ ...week, earnings: [{ kind: 'leave', leave: 'annual', amount: nzd(1_000n), minutes: 15n, asAt }] }));
  assert.equal(slip.earnings[0]!.asAt, asAt);
});

test('a payslip lists the other deductions', () => {
  const fee = { name: 'Union fee', amount: nzd(1_000n) };
  const slip = payslipOf(calculatePay({ ...week, deductions: [{ ...fee, authority: 'written-consent' }] }));
  assert.deepEqual(slip.deductions.at(-1), fee);
});

test('a payslip has a name for every other kind of leave', () => {
  const kinds: LeaveKind[] = ['annual', 'public-holiday', 'alternative', 'bereavement'];
  const slip = payslipOf(calculatePay({ ...week, earnings: kinds.map((leave) => ({ kind: 'leave', leave, amount: nzd(1_000n), minutes: 15n, ...(leave === 'public-holiday' && { worked: false }) })) }));
  assert.deepEqual(slip.earnings.map(({ name }) => name), ['Annual holidays', 'Public holiday', 'Alternative holiday', 'Paid leave']);
});

test('time alone is held to the minimum wage of the day worked', () => {
  const paid = (changes: Partial<PayRun>) => () => calculatePay({ ...week, ...changes });
  const at = (rate: bigint) => [time(60n, rate)];
  assert.doesNotThrow(paid({ earnings: at(2_395n) }));
  assert.throws(paid({ earnings: at(2_394n) }), { code: 'below-minimum-wage' });
  assert.doesNotThrow(paid({ minimumWage: 'training', lowerWageConditionsMet: true, earnings: at(1_916n) }));
  assert.throws(paid({ minimumWage: 'training', lowerWageConditionsMet: true, earnings: at(1_915n) }), { code: 'below-minimum-wage' });

  const nineteen = parseDate('2007-03-23');
  assert.doesNotThrow(paid({ bornOn: nineteen, minimumWage: 'startingOut', lowerWageConditionsMet: true, earnings: at(1_916n) }));
  assert.throws(paid({ bornOn: nineteen, minimumWage: 'startingOut', lowerWageConditionsMet: true, earnings: at(1_915n) }), { code: 'below-minimum-wage' });
  assert.throws(paid({ bornOn: nineteen, minimumWage: 'training', earnings: at(3_000n) }), /from 20/);
  assert.throws(paid({ bornOn: nineteen, minimumWage: 'startingOut', earnings: [time(60n, 3_000n, '2027-03-23')] }), /16 to 19/);
  assert.doesNotThrow(paid({ bornOn: parseDate('2011-03-23'), earnings: at(100n) }));
  assert.throws(paid({ bornOn: parseDate('2011-03-22'), earnings: at(100n) }), { code: 'below-minimum-wage' });

  const april = { period: { from: parseDate('2027-03-29'), to: parseDate('2027-04-04') }, earnings: [time(60n, 9_000n, '2027-04-01')] };
  assert.throws(paid(april), { code: 'minimum-wage-not-entered' });
});

test('what cannot be worked out is refused', () => {
  const refused = (changes: Partial<PayRun>, expected: { code: RefusalCode } | RegExp) =>
    assert.throws(() => calculatePay({ ...week, ...changes }), expected);
  refused({ kiwisaver: { ...week.kiwisaver, contribution: 'inside-the-pay-agreed' } }, { code: 'kiwisaver-inside-the-pay' });
  refused({ deductions: [{ name: 'Tools', amount: nzd(100n), authority: null }] }, { code: 'deduction-without-consent' });
  refused({ deductions: [{ name: 'Advance', amount: nzd(73_584n), authority: 'written-consent' }] }, /more than the pay/);
  refused({ deductions: [{ name: 'Advance', amount: nzd(-1n), authority: 'written-consent' }] }, /negative/);
  refused({ earnings: [{ kind: 'other-pay', name: 'Reversal', amount: nzd(-1n), minutes: 'not-wages' }] }, /negative/);
  refused({ earnings: [time(-1n, 3_000n)] }, /negative/);
  refused({ earnings: [time(60n, -1n)] }, /negative/);
  refused({ earnings: [time(60n, 3_000n, '2027-03-29')] }, /within the pay period/);
  refused({ period: { from: week.period.to, to: week.period.from } }, /before it starts/);
  assert.equal(
    calculatePay({ ...week, deductions: [{ name: 'Advance', amount: nzd(73_583n), authority: 'required-by-law' }] }).net.minor,
    0n,
  );
});

const wages = (amount: bigint): Earning => ({ kind: 'other-pay', name: 'Wages', amount: nzd(amount), minutes: 600n });

test('ACC weekly compensation is left out of what the employer contributes on, unless the employer includes it (KiwiSaver Act 2006 s 4)', () => {
  const compensated = (employerContributes: boolean) =>
    calculatePay({ ...week, earnings: [wages(90_000n), { kind: 'acc-weekly-compensation', amount: nzd(60_000n), employerContributes }] });
  const left = compensated(false);
  assert.deepEqual([left.gross.minor, left.kiwisaverEmployee.minor, left.kiwisaverEmployer.minor], [150_000n, 5_250n, 3_150n]);
  assert.equal(compensated(true).kiwisaverEmployer.minor, 5_250n);
  assert.throws(() => compensated(undefined as unknown as boolean), { code: 'invalid-choice', message: /ACC/ });
  assert.equal(payslipOf(left).earnings[1]?.name, 'ACC weekly compensation');
});

test('accommodation not paid in money and overseas living costs are refused by name', () => {
  for (const kind of ['accommodation-benefit', 'overseas-living-costs'] as const) {
    assert.throws(() => calculatePay({ ...week, earnings: [wages(90_000n), { kind, amount: nzd(10_000n) }] }), { code: kind });
  }
});

test('holiday pay paid out at the end of employment is not accepted as leave', () => {
  const ending = (leave: LeaveKind, takenOn?: string) =>
    calculatePay({
      ...week,
      endsEmployment: true,
      earnings: [wages(80_000n), { kind: 'leave', leave, amount: nzd(320_000n), minutes: 4800n, ...(leave === 'public-holiday' && { worked: false }), ...(takenOn && { takenOn: parseDate(takenOn) }) }],
    });
  for (const leave of ['annual', 'alternative', 'public-holiday'] as const) {
    assert.throws(() => ending(leave), { code: 'holiday-lump-sum-as-leave' });
    assert.throws(() => ending(leave, '2027-03-29'), { code: 'holiday-lump-sum-as-leave' });
    assert.doesNotThrow(() => ending(leave, '2027-03-22'));
    assert.doesNotThrow(() => ending(leave, '2027-03-28'));
  }
  assert.doesNotThrow(() => ending('sick'));
});

const otherPay = (amount: bigint, minutes: bigint | 'not-wages' | 'for-minutes-on-other-lines'): Earning => ({
  kind: 'other-pay',
  name: 'Pay',
  amount: nzd(amount),
  minutes,
});
const sick = (amount: bigint, minutes: bigint, takenOn?: string): Earning => ({
  kind: 'leave',
  leave: 'sick',
  amount: nzd(amount),
  minutes,
  ...(takenOn && { takenOn: parseDate(takenOn) }),
});
const paying =
  (earnings: Earning[], changes: Partial<PayRun> = {}) =>
  () =>
    calculatePay({ ...week, ...changes, earnings });
const below = { code: 'below-minimum-wage' } as const;
const intoApril = { period: { from: week.period.from, to: parseDate('2027-04-01') } };

test('work is held to the minimum wage for the minutes paid', () => {
  assert.doesNotThrow(paying([otherPay(95_800n, 2400n)]));
  assert.throws(paying([otherPay(95_799n, 2400n)]), below);
  for (const unsaid of [undefined as unknown as bigint, 0n, -1n]) {
    assert.throws(paying([otherPay(95_800n, unsaid)]), { code: 'invalid-choice', message: /minutes/ });
    assert.throws(paying([sick(95_800n, unsaid)]), { code: 'invalid-choice', message: /minutes/ });
  }
  assert.throws(paying([sick(95_800n, 'not-wages' as unknown as bigint)]), { code: 'invalid-choice' });
  assert.doesNotThrow(paying([otherPay(100n, 'not-wages')]));
  assert.throws(paying([otherPay(95_800n, 2400n)], intoApril), { code: 'minimum-wage-not-entered' });
});

test('each line of work reaches the minimum wage, and only pay for minutes on other lines makes up a shortfall', () => {
  const commission = otherPay(30_000n, 'for-minutes-on-other-lines');
  assert.throws(paying([time(600n, 1_500n), time(1_800n, 3_000n)]), below);
  assert.throws(paying([time(2_340n, 3_000n), time(60n, 0n, '2027-03-23', 'Unpaid')]), below);
  assert.throws(paying([otherPay(95_799n, 2400n), otherPay(200_000n, 480n)]), below);
  assert.doesNotThrow(paying([otherPay(90_000n, 2400n), commission]));
  assert.doesNotThrow(paying([otherPay(90_000n, 2400n), otherPay(5_800n, 'for-minutes-on-other-lines')]));
  assert.throws(paying([otherPay(90_000n, 2400n), otherPay(5_799n, 'for-minutes-on-other-lines')]), below);
  assert.doesNotThrow(paying([time(60n, 2_090n), time(60n, 2_700n), otherPay(305n, 'for-minutes-on-other-lines')]));
  assert.throws(paying([time(60n, 2_090n), time(60n, 2_700n), otherPay(304n, 'for-minutes-on-other-lines')]), below);
  assert.throws(paying([otherPay(90_000n, 2400n), otherPay(30_000n, 'not-wages')]), below);
  assert.throws(paying([otherPay(90_000n, 2400n), sick(100_000n, 480n)]), below);
  assert.throws(paying([commission]), { code: 'invalid-choice', message: /minutes/ });
  assert.doesNotThrow(paying([sick(95_800n, 2400n), commission]));
});

test('a board or lodging deduction is at most the value agreed, or a share of the minimum wage (s 7(1))', () => {
  const taken = (provides: 'board' | 'lodging', amount: bigint, agreed?: bigint, changes: Partial<PayRun> = {}) =>
    paying([otherPay(200_000n, 2400n)], {
      deductions: [
        { name: provides, amount: nzd(amount), authority: 'written-consent', provides, ...(agreed !== undefined && { agreedCashValue: nzd(agreed) }) },
      ],
      ...changes,
    });
  const over = { code: 'board-or-lodging-over-the-cap' } as const;
  assert.doesNotThrow(taken('board', 14_370n));
  assert.throws(taken('board', 14_371n), over);
  assert.doesNotThrow(taken('lodging', 4_790n));
  assert.throws(taken('lodging', 4_791n), over);
  assert.doesNotThrow(taken('board', 20_000n, 20_000n));
  assert.throws(taken('lodging', 3_001n, 3_000n), over);
  assert.doesNotThrow(taken('board', 50_000n, undefined, { bornOn: parseDate('2012-03-23') }));
  const odd = (amount: bigint) =>
    paying([otherPay(200_000n, 2401n)], { deductions: [{ name: 'Board', amount: nzd(amount), authority: 'written-consent', provides: 'board' }] });
  assert.doesNotThrow(odd(14_375n));
  assert.throws(odd(14_376n), over);
  assert.throws(taken('board', 100n, -1n), { code: 'invalid-amount' });
  const withLeave = (cents: bigint, amount: bigint) =>
    paying([otherPay(200_000n, 2400n), sick(cents, 2400n)], {
      deductions: [{ name: 'Board', amount: nzd(amount), authority: 'written-consent', provides: 'board' }],
    });
  assert.throws(withLeave(0n, 14_371n), over);
  assert.doesNotThrow(withLeave(200_000n, 28_740n));
  assert.throws(withLeave(200_000n, 28_741n), over);
  const board = { name: 'Board', amount: nzd(100n), authority: 'written-consent', provides: 'board' } as const;
  assert.throws(paying([otherPay(95_800n, 2400n)], { deductions: [board, board] }), { code: 'invalid-choice' });
  const tools = { name: 'Tools', amount: nzd(100n), authority: 'written-consent', agreedCashValue: nzd(100n) } as const;
  assert.throws(paying([otherPay(95_800n, 2400n)], { deductions: [tools] }), { code: 'invalid-choice' });
});

const fortnight = { period: { from: parseDate('2027-03-15'), to: week.period.to } };
const unitNotice = (unit: string, from: string, minutes: bigint, amount: bigint, minimum: bigint) => ({
  code: 'pay-below-the-minimum-for-the-unit',
  unit,
  from: parseDate(from),
  minutes,
  amount: nzd(amount),
  minimum: nzd(minimum),
});

test('lines inside one day, week or fortnight are taken together (Minimum Wage Order 2026 cl 4)', () => {
  const uneven = [time(1200n, 2000n), time(1200n, 2790n)];
  assert.throws(paying(uneven), below);
  assert.doesNotThrow(paying(uneven, { payFixedBy: 'week' }));
  assert.doesNotThrow(paying(uneven, { ...fortnight, payFixedBy: 'other' }));
  assert.throws(paying([time(1200n, 2000n), time(1200n, 2790n, '2027-03-23')], { payFixedBy: 'day' }), below);
  assert.doesNotThrow(paying([time(240n, 2000n), time(240n, 2790n)], { payFixedBy: 'day' }));
  assert.throws(paying([time(240n, 2000n), time(240n, 2789n)], { payFixedBy: 'day' }), below);
});

test('one week does not cover another, and one fortnight does', () => {
  const salary = [time(3000n, 1917n, '2027-03-15'), time(1800n, 3194n)];
  assert.throws(paying(salary, { ...fortnight, payFixedBy: 'week' }), below);
  assert.doesNotThrow(paying(salary, { ...fortnight, payFixedBy: 'other' }));
});

test('hours over the unit are paid at the hourly rate on top of its amount', () => {
  for (const [payFixedBy, minutes, amount] of [
    ['day', 540n, 21_555n],
    ['week', 2460n, 98_195n],
    ['other', 4860n, 193_995n],
  ] as const) {
    const changes = { payFixedBy, ...(payFixedBy === 'other' && fortnight) };
    const worked = (cents: bigint): Earning => ({ ...otherPay(cents, minutes), workedOn: week.period.to }) as Earning;
    assert.deepEqual(paying([worked(amount)], changes)().notices, []);
    assert.throws(paying([worked(amount - 1n)], changes), below);
  }
});

test('fewer hours than the unit, paid under its whole amount, is paid with a notice', () => {
  const day = paying([time(240n, 2395n)], { payFixedBy: 'day' })();
  assert.deepEqual(day.notices, [unitNotice('day', '2027-03-22', 240n, 9_580n, 19_160n)]);
  const wholeDay = { ...otherPay(19_160n, 240n), workedOn: week.period.to } as Earning;
  assert.deepEqual(paying([wholeDay], { payFixedBy: 'day' })().notices, []);
  const second = paying([time(2400n, 2395n, '2027-03-15'), time(1200n, 2395n)], { ...fortnight, payFixedBy: 'week' })();
  assert.deepEqual(second.notices, [unitNotice('week', '2027-03-22', 1200n, 47_900n, 95_800n)]);
  const partTime = paying([otherPay(95_800n, 2400n)], { ...fortnight, payFixedBy: 'other' })();
  assert.deepEqual(partTime.notices, [unitNotice('fortnight', '2027-03-15', 2400n, 95_800n, 191_600n)]);
  const withSickDay = paying([otherPay(76_640n, 1920n), sick(19_160n, 480n)], { payFixedBy: 'week' })();
  assert.deepEqual(withSickDay.notices, []);
  assert.deepEqual(paying([time(240n, 2395n)])().notices, []);
});

test('the unit notice is for work in the period, by someone old enough for a minimum', () => {
  const byWeek = { payFixedBy: 'week' } as const;
  assert.deepEqual(paying([sick(100n, 480n)], byWeek)().notices.map(({ code }) => code), ['leave-below-minimum-wage']);
  assert.deepEqual(paying([time(240n, 100n)], { ...byWeek, bornOn: parseDate('2012-03-23') })().notices, []);
  const holiday: Earning = {
    kind: 'leave',
    leave: 'public-holiday',
    amount: nzd(19_160n),
    minutes: 480n,
    takenOn: parseDate('2027-03-19'),
    worked: true,
  };
  const earlierPays = [{ paidOn: parseDate('2027-03-18'), gross: nzd(95_800n) }];
  const late = paying([time(2400n, 2395n), holiday], { ...byWeek, earlierPays })();
  assert.deepEqual(late.notices, []);
  const acrossApril = { ...byWeek, period: { from: parseDate('2027-03-29'), to: parseDate('2027-04-04') } };
  const march = paying([time(240n, 2395n, '2027-03-29')], acrossApril)();
  assert.deepEqual(march.notices, [unitNotice('week', '2027-03-29', 240n, 9_580n, 95_800n)]);
});

test('the lower rates have their own day amount', () => {
  const young = { payFixedBy: 'day', bornOn: parseDate('2009-01-01'), minimumWage: 'startingOut', lowerWageConditionsMet: true } as const;
  assert.deepEqual(paying([time(240n, 1916n)], young)().notices, [unitNotice('day', '2027-03-22', 240n, 7_664n, 15_328n)]);
});

test('pay by the week or longer needs a period of whole weeks or fortnights, and dated work when it holds several', () => {
  const salary = [otherPay(200_000n, 4800n)];
  const refused = { code: 'pay-period-not-whole-weeks-or-fortnights' };
  assert.throws(paying(salary, { payFixedBy: 'other' }), refused);
  assert.throws(paying(salary, { payFixedBy: 'week', ...intoApril }), refused);
  assert.throws(paying(salary, { ...fortnight, payFixedBy: 'week' }), { code: 'invalid-date', message: /Date each line/ });
  const outside = { ...otherPay(95_800n, 2400n), workedOn: parseDate('2027-03-29') } as Earning;
  assert.throws(paying([outside], { payFixedBy: 'week' }), { code: 'invalid-date' });
  assert.throws(paying(salary, { payFixedBy: undefined as unknown as PayRun['payFixedBy'] }), { code: 'invalid-choice' });
});

test('leave not worked below the minimum wage is paid with a notice of both figures', () => {
  const pay = paying([sick(14_370n, 480n), sick(19_160n, 480n)])();
  assert.equal(pay.gross.minor, 33_530n);
  assert.deepEqual(pay.notices, [
    { code: 'leave-below-minimum-wage', leave: 'sick', minutes: 480n, amount: nzd(14_370n), minimum: nzd(19_160n) },
  ]);
  assert.deepEqual(paying([otherPay(95_800n, 2400n)])().notices, []);
  assert.throws(paying([sick(95_800n, 2400n)], intoApril), { code: 'minimum-wage-not-entered' });
  const takenInMarch = paying([sick(95_799n, 2400n, '2027-03-31')], intoApril)();
  assert.equal(takenInMarch.notices[0]?.minimum.minor, 95_800n);
});

test('a public holiday line says whether it was worked, and work on it is held to the minimum wage (Holidays Act 2003 s 50)', () => {
  const holiday = (amount: bigint, worked?: boolean): Earning => ({
    kind: 'leave',
    leave: 'public-holiday',
    amount: nzd(amount),
    minutes: 480n,
    ...(worked !== undefined && { worked }),
  });
  assert.throws(paying([holiday(19_160n)]), { code: 'invalid-choice', message: /worked/ });
  assert.doesNotThrow(paying([holiday(19_160n, true)]));
  assert.throws(paying([holiday(19_159n, true)]), below);
  assert.equal(paying([holiday(19_159n, false)])().notices.length, 1);
  assert.throws(paying([{ ...sick(19_160n, 480n), worked: true } as Earning]), { code: 'invalid-choice', message: /public holiday/ });
});

test('leave taken before the pay period and after the last pay is paid late as wages', () => {
  const earlierPays = [
    { paidOn: parseDate('2027-03-11'), gross: nzd(92_628n) },
    { paidOn: parseDate('2027-03-18'), gross: nzd(92_628n) },
  ];
  const annual = (takenOn: string, endsEmployment: boolean, paidBefore = earlierPays) =>
    paying([wages(80_000n), { kind: 'leave', leave: 'annual', amount: nzd(30_000n), minutes: 480n, takenOn: parseDate(takenOn) }], {
      endsEmployment,
      earlierPays: paidBefore,
    });
  const late = annual('2027-03-19', true)();
  assert.equal(late.extraPayRateBasisPoints, null);
  assert.equal(late.gross.minor, 110_000n);
  assert.doesNotThrow(annual('2027-03-19', false));
  assert.throws(annual('2027-03-18', true), { code: 'holiday-lump-sum-as-leave' });
  assert.throws(annual('2027-03-18', false), { code: 'invalid-date' });
  assert.throws(annual('2027-03-19', false, []), { code: 'invalid-date' });
  assert.throws(paying([sick(30_000n, 480n, '2027-03-18')], { earlierPays }), { code: 'invalid-date' });
  assert.doesNotThrow(annual('2027-03-29', false));
  assert.throws(paying([sick(30_000n, 480n, '2027-03-29')]), { code: 'invalid-date' });
});

test('an exemption permit under the Minimum Wage Act is refused by name', () => {
  for (const earning of [otherPay(95_800n, 2400n), otherPay(100n, 'not-wages')]) {
    assert.throws(paying([earning], { minimumWage: 'exemption-permit' }), { code: 'minimum-wage-exemption-permit' });
  }
});

test('the starting-out and training wage need the employer to confirm their conditions are met', () => {
  const nineteen = { bornOn: parseDate('2007-03-23'), minimumWage: 'startingOut' as const, earnings: [time(60n, 1_916n)] };
  const adult = { minimumWage: 'training' as const, earnings: [time(60n, 1_916n)] };
  for (const changes of [nineteen, adult]) {
    assert.throws(() => calculatePay({ ...week, ...changes }), { code: 'lower-wage-conditions-not-confirmed' });
    assert.doesNotThrow(() => calculatePay({ ...week, ...changes, lowerWageConditionsMet: true }));
  }
  for (const changes of [{ ...nineteen, minimumWage: 'training' as const }, { ...adult, minimumWage: 'startingOut' as const }]) {
    assert.throws(() => calculatePay({ ...week, ...changes, lowerWageConditionsMet: true }), { code: 'invalid-rate' });
  }
});

test('an alternative holiday exchanged for payment is refused by name (Holidays Act 2003 s 61)', () => {
  const earnings: Earning[] = [wages(90_000n), { kind: 'alternative-holiday-exchanged', amount: nzd(20_000n) }];
  assert.throws(() => calculatePay({ ...week, earnings }), { code: 'alternative-holiday-exchanged' });
});

test('an extra pay taxed at the lowest rate is told apart for the employment information file', () => {
  const bonus = (earlier: bigint) =>
    calculatePay({
      ...week,
      taxCode: parseTaxCode('M'),
      earnings: [{ kind: 'extra', name: 'Bonus', amount: nzd(10_000n) }],
      earlierPays: earlier === 0n ? [] : [{ paidOn: parseDate('2027-03-25'), gross: nzd(earlier) }],
    });
  assert.equal(extraPayTaxedAtLowestRate(bonus(0n)), true);
  assert.equal(extraPayTaxedAtLowestRate(bonus(100_000n)), false);
  assert.equal(extraPayTaxedAtLowestRate(calculatePay(week)), false);
});
