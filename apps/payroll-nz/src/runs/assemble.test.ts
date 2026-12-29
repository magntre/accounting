import { payslipOf } from '../../../../libs/payroll-nz/src/nz/calc/payslip.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate as day } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { HolidayRegion } from '../../../../libs/payroll-nz/src/nz/holiday-regions.ts';
import { assembleRun, type Employed, type RunFacts, type RunRequest } from './assemble.ts';
import { paidElsewhereReason } from './standing.ts';
import { daysWithoutOvertime } from './day-pay.ts';
import { takenBy } from './paid-leave.ts';
import { unworkedIn } from './unworked.ts';
import { anniversaryProblem, holidayDates, unansweredHoliday } from './holidays.ts';
import type { PaidElsewhere } from './past.ts';

const week: RunRequest = {
  frequency: 'weekly',
  from: day('2027-03-01'),
  to: day('2027-03-07'),
  payDate: day('2027-03-10'),
};

const shift = (date: string, seconds = 28_800n) => ({
  id: `h${date}`,
  date: day(date),
  ordinarySeconds: seconds,
  overtimeSeconds: 0n,
  approved: true,
});

const cook: Employed = {
  id: 'e1',
  employee: 'E01',
  role: 'Cook',
  starts: day('2027-02-01'),
  ends: null,
  bornOn: day('1990-01-01'),
  terms: [{ dated: day('2027-02-01'), rateCents: 3000n, ratePer: 'hour', payCycle: 'weekly', holidayRegion: 'auckland', workPattern: 'mon=8 tue=8 wed=8 thu=8 fri=8' }],
  declarations: [{ received: day('2027-02-01'), taxCode: 'M', kiwisaver: 'member', rate: '4', esctCents: 6_000_000n }],
  hours: ['2027-03-01', '2027-03-02', '2027-03-03'].map((date) => shift(date)),
  leave: [],
  answers: new Map(),
  past: { opening: [], openingDays: [], runs: [], records: [], leftOut: [] },
};

const sinceLastYear = {
  starts: day('2026-01-01'),
  terms: [{ ...cook.terms[0]!, dated: day('2026-01-01') }],
  declarations: [{ ...cook.declarations[0]!, received: day('2026-01-01') }],
};

const run = (change: Partial<Employed> = {}, request: Partial<RunRequest> = {}, facts: Partial<RunFacts> = {}) =>
  assembleRun(
    { ...week, ...request },
    { today: day('2027-03-08'), switchesOn: day('2027-03-01'), employments: [{ ...cook, ...change }], ...facts },
  );

const refusal = (...given: Parameters<typeof run>) => {
  const result = run(...given);
  assert.ok('refused' in result, 'was not refused');
  return result.refused.join('; ');
};

test('the approved hours of a period are paid at the rate of the terms, with the declared KiwiSaver rate', () => {
  const result = run({ hours: [...cook.hours, shift('2027-03-08')] });
  assert.ok('pays' in result, JSON.stringify('refused' in result && result.refused));
  const [{ pay, hoursIds, employmentId }] = result.pays as [(typeof result.pays)[number]];
  assert.equal(employmentId, 'e1');
  assert.deepEqual(hoursIds, ['h2027-03-01', 'h2027-03-02', 'h2027-03-03']);
  assert.equal(pay.gross.minor, 72_000n);
  assert.equal(pay.kiwisaverEmployee.minor, 2_880n);
  assert.equal(pay.paye.minor, 11_760n);
  assert.equal(pay.net.minor, pay.gross.minor - pay.paye.minor - pay.kiwisaverEmployee.minor);
});

test('anything waiting for approval or not worked out yet refuses the run and says who and why', () => {
  const [first] = cook.hours;
  assert.match(refusal({ hours: [{ ...first!, approved: false }] }), /E01 as Cook: has hours or leave waiting/);
  assert.match(refusal({ leave: [{ id: 'l', date: day('2027-03-04'), kind: 'annual', approved: true }] }), /no agreement on record/);
  assert.match(refusal({ leave: [{ id: 'l', date: day('2027-03-04'), kind: 'unpaid', approved: false }] }), /waiting for approval/);
  assert.match(refusal({ hours: [], terms: [{ ...cook.terms[0]!, ratePer: 'year' }] }), /not paid by the hour/);
  assert.match(refusal({ hours: [{ ...first!, overtimeSeconds: 3600n }] }), /overtime on 2027-03-01 and the terms of that day give no overtime rate/);
  assert.match(refusal({ hours: [shift('2027-03-01', 26_388n)] }), /whole minutes/);
  assert.match(refusal({ terms: [...cook.terms, { ...cook.terms[0]!, dated: day('2027-03-03'), payCycle: 'monthly' }] }), /changes pay cycle within the period/);
  assert.match(refusal({ terms: [{ ...cook.terms[0]!, payCycle: 'monthly' }, { ...cook.terms[0]!, dated: day('2027-03-03') }] }), /changes pay cycle within the period/);
  assert.match(refusal({ starts: day('2027-03-03'), terms: [{ ...cook.terms[0]!, dated: day('2027-03-03') }] }), /before any terms/);
  assert.match(refusal({ terms: [...cook.terms, { ...cook.terms[0]!, dated: day('2027-03-03'), ratePer: 'year' }] }), /not paid by the hour/);
  assert.match(refusal({ terms: [{ ...cook.terms[0]!, ratePer: 'year' }] }), /by the hour/);
  assert.match(refusal({ terms: [] }), /no terms/);
  assert.match(refusal({ declarations: [] }), /no tax code declaration/);
  assert.match(refusal({}, { payDate: day('2040-01-01') }), /^E01 as Cook: A date the app has no rules for yet\. This person cannot be paid here yet$/);
  assert.match(refusal({ terms: [{ ...cook.terms[0]!, rateCents: 100n }] }), /E01 as Cook: .*minimum wage/i);
});

const withOvertime = { terms: [{ ...cook.terms[0]!, overtimeRateCents: 4500n }] };

test('overtime is paid at the overtime rate of the terms, on a line of its own', () => {
  const [first, ...rest] = cook.hours;
  const result = run({ ...withOvertime, hours: [{ ...first!, overtimeSeconds: 7200n }, ...rest] });
  assert.ok('pays' in result, JSON.stringify('refused' in result && result.refused));
  const { pay } = result.pays[0]!;
  assert.equal(pay.gross.minor, 81_000n);
  assert.deepEqual(
    pay.lines.flatMap((line) => (line.kind === 'time' && line.name === 'Cook, overtime' ? [[line.minutes, line.amount.minor]] : [])),
    [[120n, 9_000n]],
  );
});

test('a day of overtime alone is paid, and counts as worked against leave on it', () => {
  const only = { ...shift('2027-03-04', 0n), overtimeSeconds: 7200n };
  const result = run({ ...withOvertime, hours: [...cook.hours, only] });
  assert.ok('pays' in result, JSON.stringify('refused' in result && result.refused));
  assert.equal(result.pays[0]!.pay.gross.minor, 81_000n);
  for (const [kind, said] of [['annual', /hours worked and annual holidays/], ['sick', /hours worked and sick leave/]] as const) {
    const leave = [{ id: 'l', date: only.date, kind, approved: true }];
    assert.match(refusal({ ...withOvertime, hours: [...cook.hours, only], leave }), said);
  }
});

test('the overtime rate is that of the terms of the day worked', () => {
  const [terms] = withOvertime.terms;
  const changed = [terms!, { ...terms!, dated: day('2027-03-03'), overtimeRateCents: 6000n }];
  const hours = cook.hours.map((one) => ({ ...one, overtimeSeconds: 3600n }));
  const result = run({ terms: changed, hours });
  assert.ok('pays' in result, JSON.stringify('refused' in result && result.refused));
  assert.equal(result.pays[0]!.pay.gross.minor, 72_000n + 4_500n * 2n + 6_000n);
  const unrated = [terms!, { ...cook.terms[0]!, dated: day('2027-03-03') }];
  assert.match(refusal({ terms: unrated, hours }), /overtime on 2027-03-03/);
});

test('overtime worked on a public holiday is paid at time and a half of the overtime rate', () => {
  const holiday = { ...shift('2027-03-26'), overtimeSeconds: 7200n };
  assert.equal(overEaster({ ...withOvertime, hours: [...fourDays, holiday] }).gross, 145_500n);
  const alone = { ...holiday, ordinarySeconds: 0n };
  assert.equal(overEaster({ ...withOvertime, hours: [...fourDays, alone] }).gross, 109_500n);
});

test('the tax code follows the declaration at the pay date, the KiwiSaver rate the latest one in before the run', () => {
  const [first] = cook.declarations;
  const later = (received: string, rate: string) => ({ ...first!, received: day(received), rate });
  const deducted = (...declarations: Employed['declarations']) => {
    const result = run({ declarations, terms: [{ ...cook.terms[0]!, dated: week.from }] }, {}, { today: day('2027-03-11') });
    assert.ok('pays' in result, JSON.stringify('refused' in result && result.refused));
    return result.pays[0]!.pay.kiwisaverEmployee.minor;
  };
  assert.equal(deducted(later('2027-03-02', 'nothing'), first!), 0n);
  assert.equal(deducted(first!, later('2027-03-11', 'nothing')), 2_880n);
  assert.equal(deducted(later('2027-02-01', 'default')), 2_520n);
  assert.equal(deducted(first!, later('2027-03-10', 'nothing')), 0n);
  assert.equal(deducted({ ...first!, kiwisaver: 'not-a-member', rate: null, esctCents: null }), 0n);
  assert.equal(deducted(first!, later('2027-03-11', 'nothing'), later('2027-03-10', '8')), 5_760n);

  const paidEarly = (received: string) => {
    const result = run({ declarations: [first!, later(received, 'nothing')] }, { payDate: day('2027-03-03') });
    assert.ok('pays' in result, JSON.stringify('refused' in result && result.refused));
    return result.pays[0]!.pay.kiwisaverEmployee.minor;
  };
  assert.equal(paidEarly('2027-03-05'), 0n);
  assert.equal(paidEarly('2027-03-08'), 2_880n);

  const taxed = (declarations: Employed['declarations'], request: Partial<RunRequest> = {}) => {
    const result = run({ declarations }, request);
    assert.ok('pays' in result, JSON.stringify('refused' in result && result.refused));
    return result.pays[0]!.pay.paye.minor;
  };
  const secondary = { ...first!, received: day('2027-03-02'), taxCode: 'SH' };
  assert.equal(taxed([secondary, first!]), taxed([secondary]));
  assert.notEqual(taxed([secondary, first!]), taxed([first!]));
  const onThird = { payDate: day('2027-03-03') };
  assert.equal(taxed([first!, { ...secondary, received: day('2027-03-03') }], onThird), taxed([secondary], onThird));
  assert.equal(taxed([first!, { ...secondary, received: day('2027-03-04') }], onThird), taxed([first!], onThird));
  assert.match(refusal({ declarations: [later('2027-02-01', 'x')] }), /cannot be read/);
});

test('one employment that cannot be worked out refuses the run for everyone, and another cycle is left to its own run', () => {
  const other: Employed = { ...cook, id: 'e2', employee: 'E02', terms: [{ ...cook.terms[0]!, payCycle: 'monthly' }] };
  const both = (second: Employed) => run({}, {}, { employments: [cook, second] });
  const left = both(other);
  assert.ok('pays' in left);
  assert.deepEqual(left.pays.map(({ employmentId }) => employmentId), ['e1']);
  assert.deepEqual(left.withoutHours, []);
  const idle = both({ ...cook, id: 'e3', employee: 'E03', hours: [] });
  assert.ok('pays' in idle);
  assert.deepEqual(idle.withoutHours, ['e3']);
  const reason = 'E02 as Cook: has no terms of employment on record: ask whoever set up your payroll to add them';
  assert.deepEqual(both({ ...other, terms: [] }), { refused: [reason], cannot: [{ employmentId: 'e2', message: reason }] });
});

test('a run goes on without a person it cannot work out, only when that is asked for, and says who', () => {
  const salaried: Employed = { ...cook, id: 'e2', employee: 'E02', terms: [{ ...cook.terms[0]!, ratePer: 'year' }] };
  const facts = { employments: [cook, salaried] };
  const result = assembleRun(week, { today: day('2027-03-08'), switchesOn: day('2027-03-01'), ...facts }, [], ['e2']);
  assert.ok('pays' in result, JSON.stringify('refused' in result && result.refused));
  assert.deepEqual(result.pays.map(({ employmentId }) => employmentId), ['e1']);
  assert.deepEqual(result.leftOut.map(({ employmentId, reason }) => [employmentId, /not paid by the hour/.test(reason)]), [['e2', true]]);
  const workable = assembleRun(week, { today: day('2027-03-08'), switchesOn: day('2027-03-01'), employments: [cook] }, [], ['e1']);
  assert.ok('pays' in workable);
  assert.deepEqual([workable.pays.length, workable.leftOut], [1, []]);
  const unapproved: Employed = { ...cook, id: 'e3', employee: 'E03', hours: [{ ...cook.hours[0]!, approved: false }] };
  const waiting = assembleRun(week, { today: day('2027-03-08'), switchesOn: day('2027-03-01'), employments: [cook, unapproved] }, [], ['e3']);
  assert.deepEqual(waiting, { refused: ['E03 as Cook: has hours or leave waiting for approval'], cannot: [] });
  const nobody = assembleRun(week, { today: day('2027-03-08'), switchesOn: day('2027-03-01'), employments: [salaried] }, [], ['e2']);
  assert.match('refused' in nobody ? nobody.refused.join() : '', /nothing to pay/);
});

test('pay recorded as paid another way for an overlapping period keeps the person from being paid for the same days', () => {
  const across = run({ paidAcross: { from: day('2027-01-08'), to: day('2027-01-21') } });
  assert.ok('refused' in across);
  assert.match(across.refused[0]!, /paid another way for 2027-01-08 to 2027-01-21, which overlaps this period/);
});

test('someone paid for the period another way stays out of a correction, though they can be worked out', () => {
  const second: Employed = { ...cook, id: 'e2', employee: 'E02' };
  const facts = { today: day('2027-03-08'), switchesOn: day('2027-03-01'), employments: [cook, second] };
  const result = assembleRun(week, facts, [], [], ['e2']);
  assert.ok('pays' in result);
  assert.deepEqual(result.pays.map(({ employmentId }) => employmentId), ['e1']);
  assert.deepEqual(result.leftOut, [{ employmentId: 'e2', reason: 'was paid for this period another way' }]);
  const salaried: Employed = { ...second, terms: [{ ...second.terms[0]!, ratePer: 'year' }] };
  const unworkable = assembleRun(week, { ...facts, employments: [cook, salaried] }, [], [], ['e2']);
  assert.ok('pays' in unworkable);
  assert.deepEqual(unworkable.leftOut, result.leftOut);
});

test('pay a person was left out of stops only what looks back over it', () => {
  const past = { ...cook.past, leftOut: [{ from: day('2027-02-15'), to: day('2027-02-21'), holidays: [] }] };
  const leave = [{ id: 'l', date: day('2027-03-04'), kind: 'sick' as const, approved: true }];
  const off = { ...sinceLastYear, past, leave };
  assert.ok('pays' in run(off, {}, { switchesOn: undefined }));
  const alternative = [{ ...leave[0]!, kind: 'alternative' as const }];
  const uncounted = { ...off, leave: alternative, past: { ...past, leftOut: [{ ...past.leftOut[0]!, holidays: ['alternative' as const] }] } };
  assert.match(refusal(uncounted, {}, { switchesOn: undefined }), /has alternative holidays entered for 2027-02-15 to 2027-02-21/);
  const holidayWeek = { ...past, leftOut: [{ from: day('2027-02-08'), to: day('2027-02-14'), holidays: [] }] };
  assert.match(refusal({ ...off, leave: alternative, past: holidayWeek }, {}, { switchesOn: undefined }), /may have earned an alternative holiday from 2027-02-08 to 2027-02-14/);
  const averaged = new Map([[day('2027-03-04'), { working: true, average: true }]]);
  assert.match(refusal({ ...off, answers: averaged }, {}, { switchesOn: undefined }), /average daily pay cannot be worked out: they were left out of the pay run for 2027-02-15 to 2027-02-21/);
});

test('each pay cycle has its own period end, and a monthly one starts by the 28th', () => {
  const ends = (frequency: RunRequest['frequency'], from: string) =>
    refusal({}, { frequency, from: day(from), to: day('2027-01-01') }, { switchesOn: undefined });
  assert.match(ends('fortnightly', '2027-03-01'), /ends on 2027-03-14/);
  assert.match(ends('four-weekly', '2027-03-01'), /ends on 2027-03-28/);
  assert.match(ends('monthly', '2027-02-01'), /ends on 2027-02-28/);
  assert.match(ends('monthly', '2027-02-28'), /ends on 2027-03-27/);
  assert.match(ends('monthly', '2027-03-31'), /first 28 days/);
  assert.ok('pays' in run({}, {}, { today: week.to }), 'a period can be run on its last day');
});

test('the first and last day of the period are in it, and what waits outside it does not hold it up', () => {
  const waiting = (date: string) => ({ ...shift(date), approved: false });
  const result = run({ hours: [waiting('2027-02-28'), shift('2027-03-01'), shift('2027-03-07'), waiting('2027-03-08')] });
  assert.ok('pays' in result, JSON.stringify('refused' in result && result.refused));
  assert.deepEqual(result.pays[0]!.hoursIds, ['h2027-03-01', 'h2027-03-07']);
});

test('terms that change within the period apply from the day they are dated', () => {
  const from = (dated: string) => run({ terms: [...cook.terms, { ...cook.terms[0]!, dated: day(dated), rateCents: 3100n }] });
  const first = from('2027-03-01');
  assert.ok('pays' in first, JSON.stringify('refused' in first && first.refused));
  assert.equal(first.pays[0]!.pay.gross.minor, 74_400n);
  for (const [dated, gross] of [['2027-03-02', 73_600n], ['2027-03-03', 72_800n], ['2027-03-07', 72_000n]] as const) {
    const changed = from(dated);
    assert.ok('pays' in changed, dated);
    assert.equal(changed.pays[0]!.pay.gross.minor, gross, dated);
  }
});

test('employment on the first or last day counts, later terms do not, and a period over new year sees both years', () => {
  assert.match(refusal({ ends: week.from }), /hours or leave on 2027-03-02, 2027-03-03, after their last day, 2027-03-01\./);
  assert.match(refusal({ starts: week.to, hours: [], terms: [{ ...cook.terms[0]!, ratePer: 'year' }] }), /not paid by the hour/);
  assert.ok('pays' in run({ terms: [...cook.terms, { ...cook.terms[0]!, dated: day('2027-03-08'), payCycle: 'monthly' }] }));
  const newYear = run({ ...sinceLastYear, hours: [] }, { from: day('2026-12-29'), to: day('2027-01-04'), payDate: day('2027-01-05') }, { today: day('2027-01-05'), switchesOn: undefined });
  assert.ok('pays' in newYear, JSON.stringify('refused' in newYear && newYear.refused));
  assert.deepEqual(newYear.pays[0]!.pay.lines.flatMap((line) => (line.kind === 'leave' ? [line.takenOn] : [])), ['2027-01-01', '2027-01-04']);
  assert.match(refusal({ declarations: [{ ...cook.declarations[0]!, rate: '150' }] }), /cannot be read/);
});

test('the first terms of someone who starts within the period are not a change within it', () => {
  const starter = (dated: string) =>
    run({ starts: day('2027-03-03'), terms: [{ ...cook.terms[0]!, dated: day(dated) }], hours: [shift('2027-03-03')] });
  for (const dated of ['2027-03-02', '2027-03-03']) assert.ok('pays' in starter(dated), dated);
  const later = starter('2027-03-04');
  assert.match('refused' in later ? later.refused.join() : '', /no terms of employment on record for the start/);
});

test('a correction takes in someone who left before the period with nothing, unless days are still entered after it', () => {
  const gone = { ...cook, ends: day('2027-02-26') };
  const stayed: Employed = { ...cook, id: 'e2', employee: 'E02' };
  const removed = cook.hours.map((one) => ({ ...one, ordinarySeconds: 0n }));
  const assembled = (change: Partial<Employed>, paidBefore: readonly string[]) =>
    assembleRun(week, { today: day('2027-03-08'), switchesOn: day('2027-03-01'), employments: [{ ...gone, ...change }, stayed] }, paidBefore);
  const result = assembled({ hours: removed, terms: [{ ...cook.terms[0]!, payCycle: 'monthly' }] }, ['e1']);
  assert.ok('pays' in result, JSON.stringify('refused' in result && result.refused));
  assert.deepEqual(result.pays.map(({ employmentId, pay, hoursIds }) => [employmentId, pay.gross.minor, pay.net.minor, hoursIds.length]), [
    ['e1', 0n, 0n, 3],
    ['e2', 72_000n, 57_360n, 3],
  ]);
  const facts = { today: day('2027-03-08'), switchesOn: day('2027-03-01'), employments: [{ ...gone, hours: removed }] };
  assert.deepEqual(unworkedIn(facts, week, ['e1']), []);
  const unpaidBefore = assembled({ hours: removed }, []);
  assert.ok('pays' in unpaidBefore);
  assert.deepEqual(unpaidBefore.pays.map(({ employmentId }) => employmentId), ['e2']);
  for (const paidBefore of [['e1'], []]) {
    const entered = assembled({ hours: removed, leave: [{ id: 'l', date: day('2027-03-04'), kind: 'sick', approved: true, seconds: 28_800n }] }, paidBefore);
    assert.equal('refused' in entered, paidBefore.length > 0);
    if ('refused' in entered) assert.match(entered.refused.join(), /hours or leave on 2027-03-04, after their last day, 2027-02-26\./);
    if ('refused' in entered) assert.equal(entered.cannot[0]!.paid, true);
  }
});

test('someone the corrected run paid cannot be left out of its correction', () => {
  const salaried = { ...cook, terms: [{ ...cook.terms[0]!, ratePer: 'year' as const }] };
  const facts = { today: day('2027-03-08'), switchesOn: day('2027-03-01'), employments: [salaried] };
  const result = assembleRun(week, facts, ['e1'], ['e1']);
  assert.deepEqual('refused' in result ? result.cannot.map(({ employmentId, paid }) => [employmentId, paid]) : [], [['e1', true]]);
});

test('a day of paid leave is paid at the rate of the terms in force on it', () => {
  const [terms] = sinceLastYear.terms;
  const changed = [terms!, { ...terms!, dated: day('2027-03-03'), rateCents: 3100n }];
  const sick = run(
    { ...sinceLastYear, terms: changed, hours: [shift('2027-03-01')], leave: ['2027-03-02', '2027-03-04'].map((date) => ({ id: `l${date}`, date: day(date), kind: 'sick' as const, approved: true, seconds: 28_800n })) },
    {},
    { switchesOn: undefined },
  );
  assert.ok('pays' in sick, JSON.stringify('refused' in sick && sick.refused));
  assert.deepEqual(sick.pays[0]!.pay.lines.flatMap((line) => (line.kind === 'leave' && line.leave === 'sick' ? [line.amount.minor] : [])), [24_000n, 24_800n]);
});

test('a day of leave takes the hours of the work pattern in force on it', () => {
  const [terms] = sinceLastYear.terms;
  const changed = [terms!, { ...terms!, dated: day('2027-03-03'), workPattern: 'mon=8 tue=8 wed=8 thu=4 fri=8' }];
  const sick = run(
    { ...sinceLastYear, terms: changed, hours: [shift('2027-03-01')], leave: ['2027-03-02', '2027-03-04'].map((date) => ({ id: `l${date}`, date: day(date), kind: 'sick' as const, approved: true })) },
    {},
    { switchesOn: undefined },
  );
  assert.ok('pays' in sick, JSON.stringify('refused' in sick && sick.refused));
  assert.deepEqual(sick.pays[0]!.pay.lines.flatMap((line) => (line.kind === 'leave' && line.leave === 'sick' ? [line.amount.minor] : [])), [24_000n, 12_000n]);
});

test('each person has the anniversary day of the region their terms name on that day', () => {
  const asOf = { today: day('2027-02-08'), switchesOn: undefined };
  const annual = { from: day('2027-02-01'), to: day('2027-02-07'), payDate: day('2027-02-10') };
  const paid = (holidayRegion: HolidayRegion) => {
    const result = run({ ...sinceLastYear, terms: [{ ...sinceLastYear.terms[0]!, holidayRegion }], hours: [shift('2027-02-02')] }, annual, asOf);
    assert.ok('pays' in result, JSON.stringify('refused' in result && result.refused));
    return result.pays[0]!.pay.lines.flatMap((line) => (line.kind === 'leave' ? [line.takenOn] : []));
  };
  assert.deepEqual(paid('auckland'), ['2027-02-01']);
  assert.deepEqual(paid('nelson'), ['2027-02-01']);
  assert.deepEqual(paid('otago'), []);
  const moved = [{ ...sinceLastYear.terms[0]!, holidayRegion: 'otago' as const }, { ...sinceLastYear.terms[0]!, dated: day('2027-02-02') }];
  const result = run({ ...sinceLastYear, terms: moved, hours: [shift('2027-02-02')] }, annual, asOf);
  assert.ok('pays' in result && result.pays[0]!.pay.lines.every((line) => line.kind !== 'leave'));
});

test('an anniversary day before any terms is asked about, not guessed', () => {
  const employed = { ...cook, starts: day('2027-01-01'), terms: [{ ...cook.terms[0]!, dated: day('2027-02-02') }] };
  const span = { from: day('2027-02-01'), to: day('2027-02-07') };
  assert.match(holidayDates(employed, span, day('2027-02-08')) as string, /where they worked on 2027-02-01 is not on record/);
});

test('a left-out period is answered for when the record gives its anniversary day', () => {
  const gap = { from: day('2027-02-01'), to: day('2027-02-07'), holidays: [] };
  const left = (anniversaryDay: PaidElsewhere['anniversaryDay']) =>
    unansweredHoliday({ ...cook, past: { ...cook.past, leftOut: [{ ...gap, elsewhere: { paidOn: day('2027-02-10'), lines: [], days: [], leave: [], publicHolidays: [], anniversaryDay } }] } }, day('2027-03-08'));
  assert.equal(left({ date: day('2027-02-01'), worked: false, alternativeOwed: false }), undefined);
  assert.equal(left(null)?.from, '2027-02-01');
});

test('a year with no anniversary days entered is refused', () => {
  const asOf = { today: day('2028-03-13'), switchesOn: undefined };
  const later = { from: day('2028-03-06'), to: day('2028-03-12'), payDate: day('2028-03-15') };
  assert.match(refusal(sinceLastYear, later, asOf), /no public holiday dates entered/i);
});

test('a public holiday is paid at the rate of the terms in force on it', () => {
  const [terms] = sinceLastYear.terms;
  const changed = [terms!, { ...terms!, dated: day('2027-01-02'), rateCents: 3100n }];
  const newYear = run({ ...sinceLastYear, terms: changed, hours: [] }, { from: day('2026-12-29'), to: day('2027-01-04'), payDate: day('2027-01-05') }, { today: day('2027-01-05'), switchesOn: undefined });
  assert.ok('pays' in newYear, JSON.stringify('refused' in newYear && newYear.refused));
  assert.deepEqual(newYear.pays[0]!.pay.lines.flatMap((line) => (line.kind === 'leave' ? [line.amount.minor] : [])), [24_000n, 24_800n]);
});

test('a run with nobody to pay says who has no hours, and a rate of nought per cent cannot be read', () => {
  const idle = run({ hours: [] });
  assert.deepEqual('refused' in idle && idle.refused, ['there is nothing to pay in this period', 'E01 as Cook: has no hours in the period']);
  const nought = run({ declarations: [{ ...cook.declarations[0]!, rate: '0' }] });
  assert.match('refused' in nought ? nought.refused.join() : '', /rate 0 cannot be read/);
});

test('a period in a year without holiday dates is refused, not thrown', () => {
  const early = { from: day('2025-03-03'), to: day('2025-03-09'), payDate: day('2025-03-11') };
  assert.match(refusal({ starts: day('2025-01-01'), terms: [{ ...cook.terms[0]!, dated: day('2025-01-01') }] }, early, { switchesOn: undefined }), /no public holiday dates entered/i);
});

test('unpaid leave pays nothing and does not stop the run', () => {
  const result = run({ leave: [{ id: 'l1', date: day('2027-03-04'), kind: 'unpaid', approved: true }] });
  assert.ok('pays' in result, JSON.stringify('refused' in result && result.refused));
  assert.deepEqual(result.pays[0]!.leaveIds, ['l1']);
  assert.equal(result.pays[0]!.pay.gross.minor, 72_000n);
});

test('the period is whole, over and after the switch', () => {
  assert.match(refusal({}, { to: day('2027-03-06') }), /ends on 2027-03-07/);
  assert.match(refusal({}, {}, { today: day('2027-03-06') }), /not ended/);
  assert.match(refusal({}, { payDate: day('2027-02-28') }), /before the period/);
  assert.match(refusal({}, {}, { switchesOn: day('2027-03-02') }), /before the switch/);
});

test('an employment on another pay cycle, ended or without hours is left out', () => {
  const nothing = /nothing to pay/;
  assert.match(refusal({ terms: [{ ...cook.terms[0]!, payCycle: 'monthly' }] }), nothing);
  assert.match(refusal({ ends: day('2027-02-28') }), nothing);
  assert.match(refusal({ hours: [] }), nothing);
});

const easter = { from: day('2027-03-22'), to: day('2027-03-28'), payDate: day('2027-03-31') };
const goodFriday = day('2027-03-26');
const fourDays = ['2027-03-22', '2027-03-23', '2027-03-24', '2027-03-25'].map((date) => shift(date));
const varying = [{ ...cook.terms[0]!, workPattern: 'not-specified' }];

const overEaster = (change: Partial<Employed> = {}) => {
  const result = run({ hours: fourDays, ...change }, easter, { today: day('2027-03-29') });
  assert.ok('pays' in result, JSON.stringify('refused' in result && result.refused));
  const [{ pay, alternativeDates, leaveIds }] = result.pays as [(typeof result.pays)[number]];
  return { gross: pay.gross.minor, alternativeDates, leaveIds, lines: pay.lines.length };
};

test('a public holiday not worked after overtime is noted as paid without it', () => {
  const [monday, ...others] = fourDays;
  const noted = (hours: Employed['hours']) => {
    const result = run({ ...withOvertime, hours }, easter, { today: day('2027-03-29') });
    assert.ok('pays' in result, JSON.stringify('refused' in result && result.refused));
    return result.pays[0]!.pay.withoutOvertime;
  };
  assert.deepEqual(noted([{ ...monday!, overtimeSeconds: 3600n }, ...others]), [goodFriday]);
  assert.equal(noted(fourDays), undefined);
});

test('overtime a person would have worked on a public holiday is paid at the overtime rate, and needs one in the terms', () => {
  const goodFriday = day('2027-03-26');
  const paid = (answers: Employed['answers'], overtimeRateCents?: bigint) =>
    run(
      { ...sinceLastYear, terms: [{ ...sinceLastYear.terms[0]!, ...(overtimeRateCents && { overtimeRateCents }) }], hours: [], answers },
      { from: day('2027-03-22'), to: day('2027-03-28'), payDate: day('2027-03-31') },
      { today: day('2027-03-29') },
    );
  const answered = new Map([[goodFriday, { working: true, overtimeSeconds: 7200n }]]);
  const [with2, without] = [paid(answered, 4500n), paid(new Map(), 4500n)];
  assert.ok('pays' in with2 && 'pays' in without);
  assert.equal(with2.pays[0]!.pay.gross.minor - without.pays[0]!.pay.gross.minor, 9_000n);
  const refused = paid(answered);
  assert.ok('refused' in refused);
  assert.match(refused.refused.join(), /2027-03-26 would have had overtime and the terms of that day give no overtime rate/);
  const long = paid(new Map([[goodFriday, { working: true, overtimeSeconds: 57_780n }]]), 4500n);
  assert.match('refused' in long ? long.refused.join() : '', /more than 24 hours/);
});

test('a public holiday not worked is paid from the pattern of the terms, one worked at time and a half with an alternative', () => {
  assert.deepEqual(overEaster(), { gross: 120_000n, alternativeDates: [], leaveIds: [], lines: 2 });
  assert.deepEqual(overEaster({ hours: [...fourDays, shift('2027-03-26')] }), {
    gross: 132_000n,
    alternativeDates: [goodFriday],
    leaveIds: [],
    lines: 2,
  });
  const entered = { id: 'l', date: goodFriday, kind: 'public-holiday' as const, approved: true };
  assert.deepEqual(overEaster({ leave: [entered] }).leaveIds, ['l']);
  assert.equal(overEaster({ answers: new Map([[goodFriday, { working: false }]]) }).gross, 96_000n);
  assert.equal(overEaster({ hours: [] }).gross, 24_000n);
  assert.deepEqual(overEaster({ leave: [{ ...entered, kind: 'sick' }] }), { gross: 120_000n, alternativeDates: [], leaveIds: ['l'], lines: 2 });
});

test('without fixed days a public holiday needs a confirmed answer, and hours where the terms set none', () => {
  const refusedFor = (change: Partial<Employed>) =>
    refusal({ hours: fourDays, terms: varying, ...change }, easter, { today: day('2027-03-29') });
  assert.match(refusedFor({}), /E01 as Cook: answer “Would the day have been worked\?” for 2027-03-26/);
  assert.match(refusedFor({ answers: new Map([[goodFriday, { working: true }]]) }), /give its hours under/);
  const fridaysOff = [{ ...cook.terms[0]!, workPattern: 'mon=8 tue=8 wed=8 thu=8' }];
  assert.match(refusedFor({ terms: fridaysOff, answers: new Map([[goodFriday, { working: true }]]) }), /give its hours under/);
  assert.equal(overEaster({ terms: varying, answers: new Map([[goodFriday, { working: false }]]) }).gross, 96_000n);
  const worked = { terms: varying, hours: [...fourDays, shift('2027-03-26')] };
  assert.deepEqual(overEaster({ ...worked, answers: new Map([[goodFriday, { working: false }]]) }).alternativeDates, []);
  assert.deepEqual(overEaster({ ...worked, answers: new Map([[goodFriday, { working: true }]]) }).alternativeDates, [goodFriday]);
});

test('a holiday is paid the confirmed hours at the rate, or average daily pay from the year before the period', () => {
  const said = (answer: { seconds?: bigint; average?: boolean }) => new Map([[goodFriday, { working: true, ...answer }]]);
  assert.equal(overEaster({ terms: varying, answers: said({ seconds: 14_400n }) }).gross, 108_000n);
  assert.equal(overEaster({ answers: said({ seconds: 14_400n }) }).gross, 108_000n);
  const past = {
    ...cook.past,
    runs: [{ periodFrom: day('2027-03-15'), periodTo: day('2027-03-21'), paidOn: day('2027-03-23'), grossCents: 100_000n, extraCents: 0n, recordIds: ['r'], leaveDays: [day('2027-03-19')] }],
    records: [{ id: 'r', date: day('2027-03-18') }],
  };
  const averaged = { terms: varying, answers: said({ seconds: 28_800n, average: true }), past, starts: day('2027-03-01') };
  assert.equal(overEaster(averaged).gross, 146_000n);
  const worked = { ...averaged, hours: [...fourDays, shift('2027-03-26')] };
  assert.match(refusal(worked, easter, { today: day('2027-03-29') }), /worked and average daily pay is chosen/);
  assert.match(
    refusal({ ...averaged, hours: fourDays, past: { ...past, records: [...past.records, { id: 'x', date: day('2027-03-17') }] } }, easter, {
      today: day('2027-03-29'),
    }),
    /average daily pay cannot be worked out: the hours or leave of 2027-03-17 are in no approved pay run/,
  );
});

test('a public holiday before the employment starts is not paid, one on its first day is', () => {
  const paid = (change: Partial<Employed>) => {
    const result = run({ ...sinceLastYear, hours: [], ...change }, easter, { today: day('2027-03-29'), switchesOn: undefined });
    assert.ok('pays' in result, JSON.stringify('refused' in result && result.refused));
    return result.pays.flatMap(({ pay }) => pay.lines).length;
  };
  const from = (starts: string) => ({
    starts: day(starts),
    terms: [{ ...cook.terms[0]!, dated: day(starts) }],
    declarations: [{ ...cook.declarations[0]!, received: day(starts) }],
  });
  assert.equal(paid(from('2027-03-26')), 1);
  assert.match(
    refusal({ ...sinceLastYear, ...from('2027-03-27'), hours: [] }, easter, { today: day('2027-03-29'), switchesOn: undefined }),
    /nothing to pay/,
  );
});

test('a holiday is paid from the terms in force on it, not from earlier ones', () => {
  const later = { ...cook.terms[0]!, dated: day('2027-03-01'), workPattern: 'mon=8 tue=8 wed=8 thu=8 fri=4' };
  assert.equal(overEaster({ terms: [later, ...cook.terms] }).gross, 108_000n);
});

test('hours of a public holiday that are not whole minutes are refused', () => {
  const terms = [{ ...cook.terms[0]!, workPattern: 'mon=8 tue=8 wed=8 thu=8 fri=8.03' }];
  assert.match(refusal({ terms, hours: fourDays }, easter, { today: day('2027-03-29') }), /whole minutes/);
});

test('a holiday on a weekend that would not be worked is paid on the following weekday', () => {
  const summer = { from: day('2026-12-28'), to: day('2027-01-03'), payDate: day('2027-01-05') };
  const facts = { today: day('2027-01-04'), switchesOn: undefined };
  const hours = ['2026-12-29', '2026-12-30', '2026-12-31'].map((date) => shift(date));
  const result = run({ ...sinceLastYear, hours }, summer, facts);
  assert.ok('pays' in result, JSON.stringify('refused' in result && result.refused));
  assert.deepEqual(
    result.pays[0]!.pay.lines.flatMap((line) => (line.kind === 'leave' ? [line.takenOn] : [])),
    ['2026-12-28', '2027-01-01'],
  );
  assert.match(refusal({ ...sinceLastYear, hours, terms: [{ ...sinceLastYear.terms[0]!, workPattern: 'not-specified' }] }, summer, facts), /worked\?” for 2026-12-26/);
});

const away = (date: string, kind: 'sick' | 'bereavement' | 'family-violence' | 'alternative' = 'sick') => ({ id: `l${date}`, date: day(date), kind, approved: true });

const paid = (change: Partial<Employed>) => {
  const result = run({ ...sinceLastYear, ...change }, {}, { switchesOn: day('2025-01-01') });
  assert.ok('pays' in result, JSON.stringify('refused' in result && result.refused));
  return result.pays[0]!.pay;
};

test('sick, bereavement and family violence days are paid as days of the terms, without hours worked', () => {
  const pay = paid({ leave: [away('2027-03-04'), away('2027-03-05', 'family-violence')] });
  assert.equal(pay.gross.minor, 72_000n + 2n * 24_000n);
  const lines = pay.lines.flatMap((line) => (line.kind === 'leave' ? [[line.leave, line.takenOn, line.amount.minor]] : []));
  assert.deepEqual(lines, [['sick', '2027-03-04', 24_000n], ['family-violence', '2027-03-05', 24_000n]]);
  assert.equal(paid({ hours: [], leave: [away('2027-03-04', 'bereavement')] }).gross.minor, 24_000n);
});

test('a day not otherwise worked is paid nothing and uses no leave', () => {
  const taken = Array.from({ length: 10 }, (_, index) => ({ kind: 'sick' as const, date: day(`2027-01-${String(index + 11)}`) }));
  assert.equal(paid({ taken, leave: [away('2027-03-06')] }).gross.minor, 72_000n);
  assert.match(refusal({ ...sinceLastYear, taken, leave: [away('2027-03-04')] }, {}, { switchesOn: day('2025-01-01') }), /more than is left/);
});

test('sick leave counts what was left at the switch, and needs it on record', () => {
  const leave = [away('2027-03-04')];
  const before = { switchesOn: day('2027-03-01') };
  assert.match(refusal({ ...sinceLastYear, leave }, {}, before), /no leave balances/);
  const left = (sickHundredths: bigint) => ({ ...sinceLastYear, leave, openingLeave: { sickSince: day('2026-07-01'), sickHundredths, alternativeHundredths: 0n } });
  assert.ok('pays' in run(left(100n), {}, before));
  assert.match(refusal(left(0n), {}, before), /more than is left/);
  assert.match(refusal(left(150n), {}, before), /part day of sick leave/);
});

test('leave before six months, a part day worked and an unconfirmed day refuse the person', () => {
  const leave = [away('2027-03-04', 'bereavement')];
  assert.match(refusal({ leave }), /before it is earned/);
  const since = { switchesOn: day('2025-01-01') };
  assert.match(refusal({ ...sinceLastYear, leave: [away('2027-03-01')] }, {}, since), /hours worked and sick leave/);
  assert.match(refusal({ ...sinceLastYear, leave: [away('2027-03-01', 'bereavement')] }, {}, since), /has hours worked and paid leave on 2027-03-01. If both are right, this person cannot be paid here yet; if not, correct them/);
  assert.match(refusal({ ...sinceLastYear, leave, continues: true }, {}, since), /under an earlier employment/);
  assert.match(refusal({ ...sinceLastYear, leave: [{ ...leave[0]!, seconds: 14_400n }] }, {}, since), /less than the day/);
  const open = [{ ...sinceLastYear.terms[0]!, workPattern: 'not-specified' }];
  assert.match(refusal({ ...sinceLastYear, terms: open, leave }, {}, since), /worked\?” for 2027-03-04/);
});

const halfDay = (partDay: 'sick-day' | 'paid' | 'unpaid', change: Partial<Employed> = {}) => ({
  ...sinceLastYear,
  hours: [...cook.hours, shift('2027-03-04', 10_800n)],
  leave: [{ ...away('2027-03-04'), seconds: 18_000n }],
  answers: new Map([[day('2027-03-04'), { working: true, partDay }]]),
  ...change,
});

test('the rest of a part day of sick leave is paid up to the day, or left unpaid, as answered', () => {
  for (const [partDay, rest, name] of [
    ['sick-day', 15_000n, 'Paid leave: rest of a part day, one day'],
    ['paid', 15_000n, 'Rest of a part day, paid without leave'],
    ['unpaid', 0n, 'Rest of a part day, not paid'],
  ] as const) {
    const pay = paid(halfDay(partDay));
    assert.equal(pay.gross.minor, 72_000n + 9_000n + rest);
    assert.deepEqual(
      pay.lines.flatMap((line) => (line.kind === 'leave' ? [[line.partDay, line.minutes, line.amount.minor]] : [])),
      [[partDay, 300n, rest]],
    );
    assert.equal(payslipOf(pay).earnings.filter((line) => line.name === name).length, 1);
    assert.deepEqual(pay.notices, paid(halfDay('paid')).notices);
  }
});

test('only a part day counted as sick leave needs a day of it left', () => {
  const taken = Array.from({ length: 10 }, (_, index) => ({ kind: 'sick' as const, date: day(`2027-01-${String(index + 11)}`) }));
  const since = { switchesOn: day('2025-01-01') };
  assert.match(refusal(halfDay('sick-day', { taken }), {}, since), /more than is left/);
  assert.ok('pays' in run(halfDay('paid', { taken }), {}, since));
  assert.ok('pays' in run(halfDay('unpaid', { taken }), {}, since));
});

test('hours worked that already come to the day leave nothing more to pay for it', () => {
  const overtime = { ...shift('2027-03-04', 3600n), overtimeSeconds: 21_600n };
  const terms = [{ ...sinceLastYear.terms[0]!, overtimeRateCents: 6000n }];
  const pay = paid(halfDay('paid', { terms, hours: [...cook.hours, overtime] }));
  assert.deepEqual(pay.lines.flatMap((line) => (line.kind === 'leave' ? [line.amount.minor] : [])), [0n]);
});

test('a part day is compared with the day and the overtime it would have had', () => {
  const terms = [{ ...sinceLastYear.terms[0]!, overtimeRateCents: 6000n }];
  for (const [partDay, rest] of [['sick-day', 12_000n], ['paid', 12_000n], ['unpaid', 0n]] as const) {
    const answers = new Map([[day('2027-03-04'), { working: true, partDay, overtimeSeconds: 7200n }]]);
    const pay = paid(halfDay(partDay, { terms, hours: [...cook.hours, shift('2027-03-04')], answers }));
    assert.deepEqual(pay.lines.flatMap((line) => (line.kind === 'leave' ? [[line.minutes, line.amount.minor]] : [])), [[120n, rest]]);
  }
  const all = { ...shift('2027-03-04'), overtimeSeconds: 7200n };
  const answered = (overtimeSeconds: bigint) => new Map([[day('2027-03-04'), { working: true, partDay: 'unpaid' as const, overtimeSeconds }]]);
  assert.match(refusal(halfDay('unpaid', { terms, hours: [...cook.hours, all], answers: answered(7200n) })), /hours of a whole day worked/);
  assert.match(refusal(halfDay('unpaid', { terms, answers: answered(61_200n) })), /more than 24 hours/);
});

test('only a part day counted as sick leave comes off the balance in later runs', () => {
  for (const [partDay, days] of [['sick-day', 1], ['paid', 0], ['unpaid', 0]] as const) {
    const taken = paid(halfDay(partDay)).lines.flatMap((line) => takenBy(line, week.from, week.to));
    assert.equal(taken.length, days);
  }
});

test('a part day left unpaid asks for no overtime answer', () => {
  const long = { ...shift('2027-03-01'), overtimeSeconds: 3600n };
  for (const [partDay, asked] of [['paid', [day('2027-03-04')]], ['unpaid', []]] as const) {
    const employed = { ...cook, ...halfDay(partDay, { hours: [long] }) };
    const line = { kind: 'leave', leave: 'sick', takenOn: day('2027-03-04'), partDay, minutes: 300n, amount: { minor: 0n, currency: 'NZD' } } as const;
    assert.deepEqual(daysWithoutOvertime(employed, [line]), asked);
  }
});

test('the hours worked and the rest of the day never come to less than the day', () => {
  const terms = [{ ...sinceLastYear.terms[0]!, rateCents: 3001n }];
  const hours = [...cook.hours, shift('2027-03-04', 10_980n)];
  const pay = paid(halfDay('paid', { terms, hours }));
  assert.equal(pay.gross.minor, 72_024n + 9_154n + 24_008n - 9_153n);
});

test('a whole day worked leaves no part of it to be sick for', () => {
  const full = halfDay('paid', { hours: [...cook.hours, shift('2027-03-04')] });
  assert.match(refusal(full, {}, { switchesOn: day('2025-01-01') }), /hours of a whole day worked/);
});

test('an alternative holiday is paid as the day and needs one that was earned or brought over', () => {
  const leave = [away('2027-03-04', 'alternative')];
  const since = { switchesOn: day('2025-01-01') };
  assert.equal(paid({ leave, earned: [day('2027-01-01')] }).gross.minor, 96_000n);
  assert.match(refusal({ ...sinceLastYear, leave }, {}, since), /more than is left/);
  const used = { ...sinceLastYear, leave, earned: [day('2027-01-01')], taken: [{ kind: 'alternative' as const, date: day('2027-02-10') }] };
  assert.match(refusal(used, {}, since), /more than is left/);
  const openingLeave = { sickSince: null, sickHundredths: null, alternativeHundredths: 100n };
  assert.ok('pays' in run({ ...sinceLastYear, leave, openingLeave }, {}, { switchesOn: day('2027-03-01') }));
  assert.match(refusal({ ...sinceLastYear, leave }), /no leave balances/);
});

test('gross to net as IR335 works code M: 52 weeks through the bands with the 1.75% levy, KiwiSaver 4% of gross', () => {
  const net = (change: Partial<Employed>) => {
    const pay = paid(change);
    return [pay.gross.minor, pay.paye.minor, pay.kiwisaverEmployee.minor, pay.net.minor];
  };
  const terms = sinceLastYear.terms[0]!;
  const fixed = {
    terms: [{ ...terms, rateCents: 2600n }],
    hours: ['2027-03-01', '2027-03-02', '2027-03-03', '2027-03-05'].map((date) => shift(date)),
    leave: [away('2027-03-04')],
  };
  assert.deepEqual(net(fixed), [104_000n, 18_059n, 4_160n, 81_781n]);
  const varying = {
    terms: [{ ...terms, rateCents: 2800n, workPattern: 'not-specified' }],
    leave: [away('2027-03-04')],
    answers: new Map([[day('2027-03-04'), { working: true, seconds: 21_600n }]]),
  };
  assert.deepEqual(net(varying), [84_000n, 14_070n, 3_360n, 66_570n]);
});

test('leave taken away is ignored, and average daily pay chosen for a day is used and refused over a gap', () => {
  const since = { switchesOn: day('2025-01-01') };
  assert.equal(paid({ leave: [{ ...away('2027-03-04'), seconds: 0n }] }).gross.minor, 72_000n);
  const answers = new Map([[day('2027-03-04'), { working: true, average: true }]]);
  assert.match(refusal({ ...sinceLastYear, leave: [away('2027-03-04')], answers }, {}, since), /no earnings to average/);
});

test('family violence leave has ten days a year of its own, and two alternative days need two earned', () => {
  const since = { switchesOn: day('2025-01-01') };
  const tenDays = Array.from({ length: 10 }, (_, index) => ({ kind: 'family-violence' as const, date: day(`2027-01-${index + 11}`) }));
  const leave = [away('2027-03-04', 'family-violence')];
  assert.match(refusal({ ...sinceLastYear, taken: tenDays, leave }, {}, since), /more than is left/);
  assert.equal(paid({ taken: tenDays, leave: [away('2027-03-04')] }).gross.minor, 96_000n);
  const two = [away('2027-03-04', 'alternative'), away('2027-03-05', 'alternative')];
  assert.match(refusal({ ...sinceLastYear, leave: two, earned: [day('2027-01-01')] }, {}, since), /2027-03-05 .*more than is left/);
  assert.equal(paid({ leave: two, earned: [day('2027-01-01'), day('2027-02-06')] }).gross.minor, 120_000n);
});

test('leave paid by a later run counts, and sick leave not earned on time at the switch refuses', () => {
  const since = { switchesOn: day('2025-01-01') };
  const later = Array.from({ length: 10 }, (_, index) => ({ kind: 'sick' as const, date: day(`2027-04-${index + 11}`) }));
  const leave = [away('2027-03-04')];
  assert.match(refusal({ ...sinceLastYear, taken: later, leave }, {}, since), /2027-03-04 .*more than is left/);
  const alternative = { taken: [{ kind: 'alternative' as const, date: day('2027-04-12') }], leave: [away('2027-03-04', 'alternative')] };
  assert.match(refusal({ ...sinceLastYear, ...alternative, earned: [day('2027-01-01')] }, {}, since), /more than is left/);
  const openingLeave = { sickSince: null, sickHundredths: null, alternativeHundredths: 0n };
  const before = { switchesOn: day('2027-03-01') };
  assert.match(refusal({ ...sinceLastYear, leave, openingLeave }, {}, before), /earned no sick leave/);
});

test('six months completed only on the switch date leave no sick leave to bring over', () => {
  const starts = day('2026-09-01');
  const openingLeave = { sickSince: null, sickHundredths: null, alternativeHundredths: 0n };
  const change = { ...sinceLastYear, starts, leave: [away('2027-03-04')], openingLeave };
  assert.ok('pays' in run(change, {}, { switchesOn: day('2027-03-01') }));
  assert.match(refusal({ ...change, starts: day('2026-08-28') }, {}, { switchesOn: day('2027-03-01') }), /earned no sick leave/);
});

test('someone the corrected run paid, with nothing left in the period, is in the correction with a pay of nothing', () => {
  const corrected = assembleRun(week, { today: day('2027-03-08'), switchesOn: day('2027-03-01'), employments: [{ ...cook, hours: [] }, { ...cook, id: 'other', hours: [] }] }, [cook.id]);
  assert.ok(!('refused' in corrected));
  const { employmentId, pay, hoursIds } = corrected.pays[0]!;
  assert.deepEqual([employmentId, pay.lines, pay.gross.minor, pay.paye.minor, pay.net.minor, hoursIds], [cook.id, [], 0n, 0n, 0n, []]);
  assert.deepEqual([corrected.pays.length, corrected.withoutHours], [1, ['other']]);
});

test('pay recorded as paid elsewhere keeps someone out of that period, and an earlier yes holds where they cannot be worked out', () => {
  const second: Employed = { ...cook, id: 'e2', employee: 'E02' };
  const facts = { today: day('2027-03-08'), switchesOn: day('2027-03-01'), employments: [cook, second] };
  const salaried: Employed = { ...second, terms: [{ ...second.terms[0]!, ratePer: 'year' }] };
  const recorded = assembleRun(week, { ...facts, employments: [cook, { ...second, paidElsewhere: true }] });
  const unworkable = assembleRun(week, { ...facts, employments: [cook, salaried] }, [], [], [], ['e2']);
  for (const result of [recorded, unworkable]) {
    assert.ok('pays' in result);
    assert.deepEqual(result.leftOut, [{ employmentId: 'e2', reason: paidElsewhereReason }]);
  }
});

test('the anniversary day of a record is the one where they worked then, and is not passed over', () => {
  const week = { from: day('2027-02-01'), to: day('2027-02-07') };
  const at = (region?: HolidayRegion) => () => region;
  assert.equal(anniversaryProblem(day('2027-02-01'), week, at('auckland')), undefined);
  assert.match(anniversaryProblem(day('2027-02-03'), week, at('auckland'))!, /2027-02-03 was not .* it is 2027-02-01/);
  assert.match(anniversaryProblem(day('2027-02-01'), week, at())!, /not on record/);
  assert.match(anniversaryProblem(day('2028-01-31'), week, at('auckland'))!, /2028 are not entered/);
  assert.match(anniversaryProblem(null, week, at('auckland'))!, /2027-02-01 was the anniversary day/);
  assert.equal(anniversaryProblem(null, week, at('otago')), undefined);
  assert.equal(anniversaryProblem(null, week, at()), undefined);
});
