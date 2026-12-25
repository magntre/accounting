import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../run/dates.ts';
import { nzd } from '../../run/money.ts';
import { journalOf } from './journal.ts';
import { calculatePay, type Earning, type LeaveKind, type PayRun } from './pay-run.ts';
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

test('a payslip names each kind of leave but family violence leave, and leaves out empty deductions', () => {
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
    { name: 'Leave', amount: nzd(24_000n) },
    { name: 'Sick leave', amount: nzd(24_000n) },
  ]);
  assert.deepEqual(slip.deductions.map(({ name }) => name), ['PAYE', 'KiwiSaver']);
  assert.doesNotMatch(JSON.stringify(slip, (_, value) => (typeof value === 'bigint' ? String(value) : value)), /violence/i);
});

test('a payslip lists the other deductions', () => {
  const fee = { name: 'Union fee', amount: nzd(1_000n) };
  const slip = payslipOf(calculatePay({ ...week, deductions: [{ ...fee, authority: 'written-consent' }] }));
  assert.deepEqual(slip.deductions.at(-1), fee);
});

test('a payslip has a name for every other kind of leave', () => {
  const kinds: LeaveKind[] = ['annual', 'public-holiday', 'alternative', 'bereavement'];
  const slip = payslipOf(calculatePay({ ...week, earnings: kinds.map((leave) => ({ kind: 'leave', leave, amount: nzd(1_000n), minutes: 15n })) }));
  assert.deepEqual(slip.earnings.map(({ name }) => name), ['Annual holidays', 'Public holiday', 'Alternative holiday', 'Bereavement leave']);
});

test('each rate is held to the minimum wage of the day worked', () => {
  const paid = (changes: Partial<PayRun>) => () => calculatePay({ ...week, ...changes });
  const at = (rate: bigint) => [time(60n, rate)];
  assert.doesNotThrow(paid({ earnings: at(2_395n) }));
  assert.throws(paid({ earnings: at(2_394n) }), { code: 'below-minimum-wage' });
  assert.doesNotThrow(paid({ minimumWage: 'training', lowerWageConditionsMet: true, earnings: at(1_916n) }));
  assert.throws(paid({ minimumWage: 'training', lowerWageConditionsMet: true, earnings: at(1_915n) }), { code: 'below-minimum-wage' });
  assert.throws(paid({ earnings: [time(60n, 3_000n), time(1n, 100n, '2027-03-23', 'Overtime')] }), { code: 'below-minimum-wage' });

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
      earnings: [wages(80_000n), { kind: 'leave', leave, amount: nzd(320_000n), minutes: 4800n, ...(takenOn && { takenOn: parseDate(takenOn) }) }],
    });
  for (const leave of ['annual', 'alternative', 'public-holiday'] as const) {
    assert.throws(() => ending(leave), { code: 'holiday-lump-sum-as-leave' });
    assert.throws(() => ending(leave, '2027-03-29'), { code: 'holiday-lump-sum-as-leave' });
    assert.doesNotThrow(() => ending(leave, '2027-03-22'));
    assert.doesNotThrow(() => ending(leave, '2027-03-28'));
  }
  assert.doesNotThrow(() => ending('sick'));
});

test('wages and leave are held to the minimum wage for the minutes paid, whatever line they are on', () => {
  const paid = (earning: Earning, changes: Partial<PayRun> = {}) => () => calculatePay({ ...week, earnings: [earning], ...changes });
  const lines = (amount: bigint, minutes: bigint | 'not-wages'): Earning[] => [
    { kind: 'other-pay', name: 'Wages', amount: nzd(amount), minutes },
    { kind: 'leave', leave: 'sick', amount: nzd(amount), minutes: minutes as bigint },
  ];
  for (const earning of lines(95_800n, 2400n)) assert.doesNotThrow(paid(earning));
  for (const earning of lines(95_799n, 2400n)) assert.throws(paid(earning), { code: 'below-minimum-wage' });
  for (const unsaid of [undefined as unknown as bigint, 0n]) {
    for (const earning of lines(95_800n, unsaid)) assert.throws(paid(earning), { code: 'invalid-choice', message: /minutes/ });
  }
  assert.doesNotThrow(paid(lines(100n, 'not-wages')[0]!));
  assert.throws(paid(lines(95_800n, 'not-wages')[1]!), { code: 'invalid-choice' });
  assert.throws(paid(lines(100n, -1n)[0]!), { code: 'invalid-choice' });
  const intoApril = { period: { from: week.period.from, to: parseDate('2027-04-01') } };
  for (const earning of lines(95_800n, 2400n)) assert.throws(paid(earning, intoApril), { code: 'minimum-wage-not-entered' });
  const takenInMarch = { kind: 'leave', leave: 'sick', amount: nzd(95_800n), minutes: 2400n, takenOn: parseDate('2027-03-31') } as const;
  assert.doesNotThrow(paid(takenInMarch, intoApril));
  assert.throws(paid({ ...takenInMarch, amount: nzd(95_799n) }, intoApril), { code: 'below-minimum-wage' });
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
