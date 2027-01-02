import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, parseDate as day, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { assembleRun, type Employed, type RunRequest, type Taken } from './assemble.ts';

const weekFrom = (from: CalendarDate): RunRequest => ({
  frequency: 'weekly',
  from,
  to: addDays(from, 6),
  payDate: addDays(from, 8),
});

const june = weekFrom(day('2026-06-15'));
const lastDay = day('2026-06-19');

const history = (from: CalendarDate, weeks: number) => ({
  opening: [],
  openingDays: [],
  records: [],
  leftOut: [],
  runs: Array.from({ length: weeks }, (_, index) => ({
    periodFrom: addDays(from, -7 * (index + 1)),
    periodTo: addDays(from, -7 * index - 1),
    paidOn: addDays(from, -7 * index + 1),
    grossCents: index < 10 ? 104_000n : 100_000n,
    extraCents: 0n,
    recordIds: [],
    leaveDays: [],
  })),
});

const weekHours = (from: CalendarDate, days: number) =>
  Array.from({ length: days }, (_, index) => ({
    id: `h${index}`,
    date: addDays(from, index),
    ordinarySeconds: 28_800n,
    overtimeSeconds: 0n,
    approved: true,
  }));

const cook = (starts: string, weeks: number): Employed => ({
  id: 'a',
  employee: 'A01',
  role: 'Cook',
  starts: day(starts),
  ends: lastDay,
  bornOn: day('1990-01-01'),
  terms: [
    {
      dated: day(starts),
      rateCents: 2600n,
      ratePer: 'hour',
      payCycle: 'weekly',
      holidayRegion: 'auckland',
      workPattern: 'mon=8 tue=8 wed=8 thu=8 fri=8',
      agreedWeek: { daysInHundredths: 500n, daySeconds: 28_800n, agreedBy: 'both', agreedOn: day(starts) },
    },
  ],
  declarations: [{ received: day(starts), taxCode: 'M', kiwisaver: 'member', rate: '4', esctCents: 6_000_000n }],
  hours: weekHours(june.from, 5),
  leave: [],
  answers: new Map(),
  past: history(june.from, weeks),
});

const newer = cook('2026-01-05', 23);
const older = cook('2025-01-06', 52);

const takenDays = (count: number): Taken[] =>
  Array.from({ length: count }, (_, index) => ({
    kind: 'annual',
    date: addDays(day('2026-02-09'), index),
    cents: 20_800n,
    periodFrom: day('2026-02-09'),
    periodTo: day('2026-02-15'),
  }));

const settled: Employed = { ...older, taken: takenDays(5), earned: [day('2026-04-03')] };

const opening = (alternativeHundredths: bigint) => ({ sickSince: null, sickHundredths: null, alternativeHundredths });

const run = (employed: Employed, request: RunRequest = june, switchesOn?: CalendarDate) =>
  assembleRun(request, { today: addDays(request.from, 10), switchesOn, employments: [employed] });

const paid = (employed: Employed, request?: RunRequest) => {
  const result = run(employed, request);
  assert.ok('pays' in result, 'refused' in result ? result.refused.join(' ') : '');
  return result.pays[0]!.pay;
};

const extras = (employed: Employed, request?: RunRequest) =>
  paid(employed, request).lines.flatMap((line) => (line.kind === 'extra' ? [[line.name, line.amount.minor] as const] : []));

const refusal = (changes: Partial<Employed>, from = older, switchesOn?: CalendarDate) => {
  const result = run({ ...from, ...changes }, june, switchesOn);
  return 'refused' in result ? result.refused.join(' ') : '';
};

test('recent overtime raises the week that holidays not taken are paid at', () => {
  const busy = settled.past.runs.map((one, index) => ({ ...one, grossCents: index < 4 ? 130_000n : 100_000n, recordIds: index ? [] : ['o'] }));
  const owed = (overtime: boolean) =>
    paid({ ...settled, past: { ...settled.past, runs: busy, records: [{ id: 'o', date: addDays(june.from, -3), overtime }] } }).gross.minor;
  assert.deepEqual([owed(true), owed(false)], [770_906n, 686_666n]);
  const month: RunRequest = { ...june, frequency: 'monthly', from: day('2026-06-01'), to: day('2026-06-30'), payDate: day('2026-06-30') };
  const monthly = { ...settled, ends: month.to, hours: [], terms: [{ ...settled.terms[0]!, payCycle: 'monthly' as const }] };
  const past = { ...settled.past, records: [{ id: 'o', date: day('2026-05-02'), overtime: true }] };
  const result = assembleRun(month, { today: addDays(month.to, 1), switchesOn: undefined, employments: [{ ...monthly, past }] });
  assert.match('refused' in result ? result.refused.join(' ') : '', /with no agreed hours or with recent overtime/);
});

test('monthly pay with no agreed hours in a day refuses the holidays not taken, not a quarter of a month', () => {
  const month: RunRequest = { ...june, frequency: 'monthly', from: day('2026-06-01'), to: day('2026-06-30'), payDate: day('2026-06-30') };
  const [terms] = settled.terms;
  const monthly = (daySeconds: bigint | null) => {
    const agreed = { ...terms!, payCycle: 'monthly' as const, agreedWeek: { ...terms!.agreedWeek!, daySeconds } };
    const employments = [{ ...settled, ends: month.to, hours: [], terms: [agreed], past: history(month.from, 52) }];
    const result = assembleRun(month, { today: addDays(month.to, 1), switchesOn: undefined, employments });
    return 'refused' in result ? result.refused.join(' ') : '';
  };
  assert.equal(monthly(800n), '');
  assert.match(monthly(null), /with no agreed hours or with recent overtime/);
});

test('ending within 12 months pays 8% of everything earned, the last week included (s 23)', () => {
  assert.deepEqual(extras(newer), [['Annual holiday pay at 8% of earnings', 195_520n]]);
  assert.equal(paid(newer).gross.minor, 104_000n + 195_520n);
});

test('after 12 months pays the holidays left, the public holiday within them, and 8% since they came due (ss 24-26, 40(3), 60(2))', () => {
  assert.deepEqual(extras(settled), [
    ['Alternative holidays not taken', 20_800n],
    ['Annual holidays not taken', 312_000n],
    ['Public holidays in the holidays not taken', 20_800n],
    ['Annual holiday pay at 8% of earnings', 222_666n],
  ]);
  assert.equal(paid(settled).gross.minor, 680_266n);
});

test('a period in which holidays came due counts towards the 8% only for its days since (s 25(2))', () => {
  const past = history(june.from, 52);
  const dates = ['2026-01-05', '2026-01-06', '2026-01-07', '2026-01-08', '2026-01-09'].map(day);
  const straddling = past.runs.map((one) => (one.periodFrom === dates[0] ? { ...one, recordIds: dates } : one));
  const dated = { ...settled, past: { ...past, runs: straddling, records: dates.map((date) => ({ id: date, date })) } };
  assert.deepEqual(extras(dated).at(-1), ['Annual holiday pay at 8% of earnings', 222_208n]);
});

test('pay recorded for a week in which holidays came due counts for its days since, leave included', () => {
  const past = history(june.from, 52);
  const worked = (date: string) => ({ date: day(date), day: 'worked' as const, hoursHundredths: 800 });
  const elsewhere = {
    paidOn: day('2026-01-14'),
    lines: [{ kind: 'time-worked' as const, amountCents: 100_000n, contractual: true, regular: true }],
    days: ['2026-01-05', '2026-01-07', '2026-01-08', '2026-01-09'].map(worked),
    leave: [{ date: day('2026-01-06'), kind: 'sick' as const }],
    publicHolidays: [],
    anniversaryDay: null,
  };
  const leftOut = [{ from: day('2026-01-05'), to: day('2026-01-11'), holidays: [], elsewhere }];
  const runs = past.runs.filter((one) => one.periodFrom !== '2026-01-05');
  assert.deepEqual(extras({ ...settled, past: { ...past, runs, leftOut } }).at(-1), ['Annual holiday pay at 8% of earnings', 222_208n]);
});

test('holidays that came due in the last week count only the pay from that day on', () => {
  const paidOut = new Map(extras(cook('2025-06-17', 52)));
  const eight = paidOut.get('Annual holiday pay at 8% of earnings')!;
  paidOut.delete('Annual holiday pay at 8% of earnings');
  const lumps = [...paidOut.values()].reduce((sum, amount) => sum + amount, 0n);
  assert.equal(eight, (8n * (62_400n + lumps) + 99n) / 100n);
});

test('the lump sums are taxed as an extra pay at the end of employment', () => {
  assert.equal(paid(settled).extraPayRateBasisPoints, 3000n);
  assert.equal(paid({ ...settled, ends: null }).extraPayRateBasisPoints, null);
});

test('days of the last week taken as annual holidays come off the holidays left', () => {
  const leave = [{ id: 'l', date: lastDay, kind: 'annual' as const, approved: true, seconds: 28_800n }];
  const away = { ...settled, leave, hours: weekHours(june.from, 4), holidayPayAgreedOn: day('2025-01-06') };
  assert.deepEqual(extras(away)[1], ['Annual holidays not taken', 291_200n]);
});

test('all holidays taken leaves only the 8% since they came due', () => {
  assert.deepEqual(extras({ ...older, taken: takenDays(20) }), [['Annual holiday pay at 8% of earnings', 194_378n]]);
});

test('leave taken or earned after the last day, as a later run paid in error holds it, is left out of the final pay', () => {
  const later = day('2026-07-06');
  const afterwards: Employed = {
    ...older,
    taken: [{ kind: 'annual', date: later, cents: 20_800n, periodFrom: later, periodTo: later }, { kind: 'alternative', date: later }],
    earned: [later],
  };
  assert.deepEqual(extras(afterwards), extras(older));
});

test('a final pay is worked out with no hours in the last period', () => {
  assert.equal(paid({ ...newer, hours: [] }).gross.minor, 187_200n);
});

test('an end on the first or last day of the period still makes its pay final', () => {
  assert.equal(extras({ ...newer, ends: june.from, hours: weekHours(june.from, 1) }).length, 1);
  assert.deepEqual(extras({ ...settled, ends: june.to }), extras(settled));
});

test('a public holiday after the end is paid once, as one within the holidays left', () => {
  const week = weekFrom(day('2026-07-06'));
  const leaving = { ...older, ends: day('2026-07-08'), hours: weekHours(week.from, 3), past: history(week.from, 52), taken: takenDays(15) };
  assert.ok(paid(leaving, week).lines.every((line) => line.kind !== 'leave'));
  assert.deepEqual(extras(leaving, week)[1], ['Public holidays in the holidays not taken', 20_800n]);
});

test('a final pay notes a public holiday not worked that was paid without overtime', () => {
  const week = weekFrom(day('2026-07-06'));
  const [monday, ...others] = weekHours(week.from, 4);
  const terms = [{ ...older.terms[0]!, overtimeRateCents: 3900n }];
  const hours = [{ ...monday!, overtimeSeconds: 3600n }, ...others];
  const leaving = { ...older, ends: day('2026-07-10'), terms, hours, past: history(week.from, 52), taken: takenDays(15) };
  assert.deepEqual(paid(leaving, week).withoutOvertime, [day('2026-07-10')]);
});

test('earlier pays are those paid before this one, without their own lump sums', () => {
  const past = history(june.from, 52);
  const later = { ...past.runs[0]!, paidOn: addDays(june.payDate, 7), grossCents: 9_000_000n };
  const bonus = { ...past.runs[0]!, grossCents: 9_104_000n, extraCents: 9_000_000n };
  assert.equal(paid({ ...settled, past: { ...past, runs: [{ ...bonus, extraCents: 0n }, ...past.runs.slice(1)] } }).extraPayRateBasisPoints, 3900n);
  assert.equal(paid({ ...settled, past: { ...past, runs: [later, ...past.runs] } }).extraPayRateBasisPoints, 3000n);
  assert.equal(paid({ ...settled, past: { ...past, runs: [bonus, ...past.runs.slice(1)] } }).extraPayRateBasisPoints, 3000n);
});

test('an earlier pay that stayed salary for tax is taxed on what was paid', () => {
  const past = history(june.from, 52);
  const taxed = { ...past.runs[0]!, taxedOrdinaryCents: 9_104_000n };
  assert.equal(paid({ ...settled, past: { ...past, runs: [taxed, ...past.runs.slice(1)] } }).extraPayRateBasisPoints, 3900n);
});

test('a final pay that cannot be worked out is refused with the reason', () => {
  const variable = { ...older.terms[0]!, workPattern: 'not-specified' };
  assert.match(refusal({ hours: weekHours(june.from, 6) }), /hours or leave on .*after their last day, 2026-06-19\./);
  assert.match(refusal({ hasUnpaidLeave: true }), /unpaid leave/);
  assert.match(refusal({ continues: true, hours: [] }), /under an earlier employment/);
  assert.match(refusal({ past: history(june.from, 0) }), /0 earlier pays/);
  assert.match(refusal({ past: history(june.from, 1) }, older, day('2026-06-01')), /worked from 2/);
  assert.match(refusal({ past: history(june.from, 8) }), /does not go back to 2025-06/);
  assert.match(refusal({ terms: [variable], answers: new Map([[lastDay, { working: true, seconds: 28_800n }]]) }), /place the holidays left/);
  assert.match(refusal({ terms: [{ ...older.terms[0]!, agreedWeek: undefined }] }), /agree no working week/);
  assert.match(refusal({ taken: takenDays(21) }), /more annual holidays than were due/);
  assert.match(refusal({ taken: takenDays(1) }, newer), /before any are due/);
  assert.match(refusal({ earned: [] , openingLeave: opening(50n) }, older), /part day of alternative holiday/);
  assert.match(refusal({ taken: [{ kind: 'alternative', date: day('2026-05-04') }] }), /more alternative holidays than were earned/);
  const overtaken = { openingLeave: opening(50n), earned: [], taken: [{ kind: 'alternative' as const, date: day('2026-05-04') }] };
  assert.match(refusal(overtaken), /more alternative holidays than were earned/);
  const unsettled = { terms: [{ ...variable, dated: newer.starts }], openingLeave: opening(100n), earned: [], hours: [] };
  assert.match(refusal(unsettled, newer), /worked\?” for 2026-06-19/);
  const idle = new Map(Array.from({ length: 7 }, (_, back) => [addDays(lastDay, -back), { working: false }] as const));
  assert.match(refusal({ ...unsettled, answers: idle }, newer), /no working day in the last week/);
  const hoarded = {
    ...opening(0n),
    annualSince: day('2025-01-06'),
    annualHundredths: 40_000n,
    advanceHundredths: 0n,
    cashedUpHundredths: 0n,
    unpaidWeeksAgreed: 0,
    unpaidWeeksOther: 0,
  };
  assert.match(refusal({ openingLeave: hoarded }, older, day('2026-01-01')), /more annual holidays left than fit in a year/);
});

test('pay a person was left out of between the pays the tax is worked from refuses the final pay', () => {
  const before = history(june.from, 52);
  const leftOut = (from: string, to: string, runs = before.runs) => ({ past: { ...before, runs, leftOut: [{ from: day(from), to: day(to), holidays: [] }] } });
  assert.match(refusal(leftOut('2026-06-08', '2026-06-14', before.runs.slice(1))), /tax on final pay is worked from the last pay\./);
  assert.match(refusal(leftOut('2026-06-08', '2026-06-14', before.runs.slice(1)), older, day('2026-04-01')), /worked from the last two pays/);
  assert.match(refusal(leftOut('2026-04-06', '2026-04-12')), /2026-04-06 to 2026-04-12, and which public holidays and regional anniversary day/);
  assert.match(refusal(leftOut('2026-05-04', '2026-05-10')), /regional anniversary day they worked in it is not all on record/);
  const elsewhere = {
    paidOn: day('2026-06-17'),
    lines: [{ kind: 'time-worked' as const, amountCents: 104_000n, contractual: true, regular: true }],
    days: [],
    leave: [],
    publicHolidays: [{ date: day('2026-04-06'), worked: false, alternativeOwed: false }],
    anniversaryDay: null,
  };
  const recorded = (from: string, to: string, runs = before.runs) => ({
    past: { ...before, runs, leftOut: [{ from: day(from), to: day(to), holidays: [], elsewhere }] },
  });
  assert.equal(refusal(recorded('2026-06-08', '2026-06-14', before.runs.slice(1))), '');
  assert.doesNotMatch(refusal(recorded('2026-04-06', '2026-04-12')), /public holiday/);
  const unasked = { ...elsewhere, publicHolidays: [] };
  const silent = { past: { ...before, leftOut: [{ from: day('2026-04-06'), to: day('2026-04-12'), holidays: [], elsewhere: unasked }] } };
  assert.match(refusal(silent), /so the alternative holidays still owing cannot be counted/);
  const { anniversaryDay, ...unsaid } = elsewhere;
  assert.equal(anniversaryDay, null);
  const half = { past: { ...before, leftOut: [{ from: day('2026-05-04'), to: day('2026-05-10'), holidays: [], elsewhere: unsaid }] } };
  assert.match(refusal(half), /regional anniversary day they worked in it is not all on record/);
  const uncounted = { past: { ...before, leftOut: [{ from: day('2026-05-04'), to: day('2026-05-10'), holidays: ['annual' as const] }] } };
  assert.match(refusal(uncounted), /annual holidays entered for 2026-05-04 to 2026-05-10/);
  const untaken = { past: { ...before, leftOut: [{ from: day('2026-05-04'), to: day('2026-05-10'), holidays: ['alternative' as const] }] } };
  assert.match(refusal(untaken), /alternative holidays entered for 2026-05-04 to 2026-05-10/);
});
