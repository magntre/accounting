import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, parseDate as day, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { assembleRun, type Employed, type RunRequest } from './assemble.ts';

const weekFrom = (from: CalendarDate): RunRequest => ({
  frequency: 'weekly',
  from,
  to: addDays(from, 6),
  payDate: addDays(from, 8),
});

const june = weekFrom(day('2026-06-15'));

const weeksBefore = (from: CalendarDate, gross: (weeksBack: number) => bigint, weeks = 52) =>
  Array.from({ length: weeks }, (_, index) => ({
    periodFrom: addDays(from, -7 * (index + 1)),
    periodTo: addDays(from, -7 * index - 1),
    paidOn: addDays(from, -7 * index + 1),
    grossCents: gross(index + 1),
    extraCents: 0n,
    recordIds: [],
    leaveDays: [],
  }));

const history = (from: CalendarDate, gross: (weeksBack: number) => bigint, weeks?: number) => ({
  opening: [],
  openingDays: [],
  records: [],
  leftOut: [],
  runs: weeksBefore(from, gross, weeks),
});

const steadyGross = (weeksBack: number) => (weeksBack <= 10 ? 104_000n : 100_000n);
const varyingGross = (weeksBack: number) => (weeksBack <= 4 ? 50_400n : 62_300n);

const agreed = { agreedBy: 'both', agreedOn: day('2025-01-06') };

const steady: Employed = {
  id: 'a',
  employee: 'A01',
  role: 'Cook',
  starts: day('2025-01-06'),
  ends: null,
  bornOn: day('1990-01-01'),
  terms: [
    {
      dated: day('2025-01-06'),
      rateCents: 2600n,
      ratePer: 'hour',
      payCycle: 'weekly',
      holidayRegion: 'auckland',
      workPattern: 'mon=8 tue=8 wed=8 thu=8 fri=8',
      agreedWeek: { daysInHundredths: 500n, daySeconds: 28_800n, ...agreed },
    },
  ],
  declarations: [{ received: day('2025-01-06'), taxCode: 'M', kiwisaver: 'member', rate: '4', esctCents: 6_000_000n }],
  hours: [],
  leave: [],
  answers: new Map(),
  past: history(june.from, steadyGross),
  holidayPayAgreedOn: day('2025-01-06'),
};

const varying: Employed = {
  ...steady,
  id: 'b',
  employee: 'B01',
  starts: day('2024-03-04'),
  terms: [
    {
      ...steady.terms[0]!,
      dated: day('2024-03-04'),
      rateCents: 2800n,
      holidayRegion: 'auckland',
      workPattern: 'not-specified',
      agreedWeek: { daysInHundredths: 300n, daySeconds: null, ...agreed },
    },
  ],
  past: history(june.from, varyingGross),
};

const annual = (...dates: string[]) => dates.map((date) => ({ id: `l${date}`, date: day(date), kind: 'annual' as const, approved: true, seconds: 28_800n }));
const shifts = (...dates: string[]) =>
  dates.map((date) => ({ id: `h${date}`, date: day(date), ordinarySeconds: 28_800n, overtimeSeconds: 0n, approved: true }));

const before = (date: string, cents = 0n, from = weekFrom(day('2026-03-02'))) =>
  ({ kind: 'annual' as const, date: day(date), cents, periodFrom: from.from, periodTo: from.to });

const run = (employed: Employed, request = june, switchesOn?: CalendarDate) =>
  assembleRun(request, { today: addDays(request.to, 1), switchesOn, employments: [employed] });

const paid = (...given: Parameters<typeof run>) => {
  const result = run(...given);
  assert.ok('pays' in result, JSON.stringify('refused' in result && result.refused));
  const { pay } = result.pays[0]!;
  const lines = pay.lines.flatMap((line) => (line.kind === 'leave' ? [[line.leave, line.takenOn, line.amount.minor]] : []));
  return { gross: pay.gross.minor, lines };
};

const refusal = (...given: Parameters<typeof run>) => {
  const result = run(...given);
  assert.ok('refused' in result, 'was not refused');
  return result.refused.join('; ');
};

const threeDays: Employed = {
  ...steady,
  leave: annual('2026-06-15', '2026-06-16', '2026-06-17'),
  hours: shifts('2026-06-18', '2026-06-19'),
};

test('steady hours: three days of annual holidays are paid at ordinary weekly pay', () => {
  assert.deepEqual(paid(threeDays), {
    gross: 104_000n,
    lines: ['2026-06-15', '2026-06-16', '2026-06-17'].map((date) => ['annual', date, 20_800n]),
  });
});

test('with overtime in the last four weeks, ordinary weekly pay is not less than the four week figure', () => {
  const past = history(june.from, (weeksBack) => (weeksBack <= 4 ? 130_000n : 100_000n));
  const worked = { id: 'o', date: day('2026-06-10'), overtime: true };
  const paidWith = { ...past, runs: past.runs.map((one, index) => ({ ...one, recordIds: index === 0 ? [worked.id] : [] })) };
  assert.equal(paid({ ...threeDays, past: { ...paidWith, records: [worked] } }).gross, 119_600n);
  assert.equal(paid({ ...threeDays, past }).gross, 104_000n);
  const first = { ...worked, date: day('2026-05-18') };
  const paidAtFirst = { ...past, runs: past.runs.map((one, index) => ({ ...one, recordIds: index === 3 ? [first.id] : [] })) };
  assert.equal(paid({ ...threeDays, past: { ...paidAtFirst, records: [first] } }).gross, 119_600n);
  const earlier = { ...worked, date: day('2026-05-17') };
  const paidLongAgo = { ...past, runs: past.runs.map((one, index) => ({ ...one, recordIds: index === 4 ? [earlier.id] : [] })) };
  assert.equal(paid({ ...threeDays, past: { ...paidLongAgo, records: [earlier] } }).gross, 104_000n);
});

test('varying hours: two days are paid at average weekly earnings, rounded once', () => {
  const answers = new Map(['2026-06-15', '2026-06-16'].map((date) => [day(date), { working: true, seconds: 28_800n }]));
  assert.deepEqual(paid({ ...varying, answers, leave: annual('2026-06-15', '2026-06-16') }).lines, [
    ['annual', '2026-06-15', 20_462n],
    ['annual', '2026-06-16', 20_462n],
  ]);
});

test('a public holiday among annual holidays stays a public holiday', () => {
  const july = weekFrom(day('2026-07-06'));
  const result = paid(
    {
      ...steady,
      past: history(july.from, (weeksBack) => (weeksBack <= 13 ? 104_000n : 100_000n)),
      leave: annual('2026-07-09', '2026-07-10'),
      hours: shifts('2026-07-06', '2026-07-07', '2026-07-08'),
    },
    july,
  );
  assert.deepEqual(result, {
    gross: 104_000n,
    lines: [
      ['public-holiday', '2026-07-10', 20_800n],
      ['annual', '2026-07-09', 20_800n],
    ],
  });
});

test('annual holidays need the agreement, an agreed week, the past pay and no unpaid leave', () => {
  assert.match(refusal({ ...threeDays, holidayPayAgreedOn: null }), /no agreement on record, made by 2026-06-15/);
  assert.match(refusal({ ...threeDays, holidayPayAgreedOn: day('2026-06-16') }), /no agreement on record/);
  assert.ok('pays' in run({ ...threeDays, holidayPayAgreedOn: day('2026-06-15') }), 'agreed on the first day');
  const { agreedWeek: _, ...bare } = steady.terms[0]!;
  assert.match(refusal({ ...threeDays, terms: [bare] }), /agree no working week/);
  assert.match(refusal({ ...threeDays, hasUnpaidLeave: true }), /unpaid leave/);
  assert.match(refusal({ ...threeDays, continues: true }), /under an earlier employment/);
  assert.match(refusal({ ...threeDays, past: history(june.from, steadyGross, 51) }), /does not go back to 2025-06-16/);
  assert.match(refusal({ ...threeDays, hours: shifts('2026-06-15') }), /has hours worked and annual holidays on 2026-06-15. If both are right, this person cannot be paid here yet; if not, correct them/);
});

test('annual holidays beyond what was earned or brought over are refused', () => {
  assert.match(refusal({ ...threeDays, starts: day('2025-07-07'), past: history(june.from, steadyGross) }), /before they are earned/);
  const used = (count: number) =>
    Array.from({ length: count }, (_, index) => before(`2026-03-${String(index + 2).padStart(2, '0')}`));
  assert.ok('pays' in run({ ...threeDays, taken: used(17) }), 'the last days left');
  assert.match(refusal({ ...threeDays, taken: used(18) }), /annual holidays on 2026-06-17 before they are earned, or more than are left/);
  const switched = day('2026-05-04');
  const opening = { sickSince: null, sickHundredths: null, alternativeHundredths: 0n, annualSince: day('2026-01-06'), advanceHundredths: 0n };
  assert.match(refusal(threeDays, june, switched), /no leave balances/);
  const none = { annualSince: null, annualHundredths: 0n, advanceHundredths: 0n };
  const brought = { ...threeDays, openingLeave: none as Employed['openingLeave'] };
  assert.match(refusal(brought, june, switched), /earned no annual holidays at the switch/);
  assert.match(refusal({ ...threeDays, openingLeave: { ...opening, annualHundredths: 200n } }, june, switched), /more than are left/);
  assert.match(refusal({ ...threeDays, openingLeave: { ...opening, annualHundredths: 2000n, advanceHundredths: 100n } }, june, switched), /in advance/);
});

test('annual holidays with only days off between them are one holiday, which an earlier run cannot join after a later one is paid', () => {
  const taken = (date: string) => [before(date)];
  assert.match(refusal({ ...threeDays, taken: taken('2026-06-22'), leave: annual('2026-06-19'), hours: [] }), /one holiday with those of 2026-06-22, which a later run paid/);
  assert.deepEqual(asAtOf({ ...threeDays, taken: taken('2026-06-11') }), [undefined, undefined, undefined]);
  assert.deepEqual(asAtOf({ ...threeDays, taken: taken('2026-07-06') }), [undefined, undefined, undefined]);
});

test('an amount that does not share out evenly leaves what is over on the last day', () => {
  const terms = [{ ...steady.terms[0]!, rateCents: 2601n, agreedWeek: { daysInHundredths: 500n, daySeconds: 26_100n, ...agreed } }];
  const lines = paid({ ...threeDays, terms, past: history(june.from, () => 90_000n) }).lines;
  assert.deepEqual(lines.map(([, , amount]) => amount), [18_857n, 18_857n, 18_859n]);
});

test('each holiday is paid on the terms in force on its first day', () => {
  const terms = [...steady.terms, { ...steady.terms[0]!, dated: day('2026-06-16'), rateCents: 3000n }];
  const apart = { ...threeDays, terms, leave: annual('2026-06-15', '2026-06-18'), hours: shifts('2026-06-16', '2026-06-17', '2026-06-19') };
  assert.deepEqual(paid(apart).lines.map(([, , amount]) => amount), [20_800n, 24_000n]);
  assert.equal(paid(apart).gross, 20_800n + 24_000n * 4n);
  const together = { ...apart, leave: annual('2026-06-15', '2026-06-16'), hours: shifts('2026-06-17', '2026-06-18', '2026-06-19') };
  assert.deepEqual(paid(together).lines.map(([, , amount]) => amount), [20_800n, 20_800n]);
  const { agreedWeek, ...unagreed } = terms[1]!;
  assert.match(refusal({ ...apart, terms: [steady.terms[0]!, unagreed] }), /agree no working week/);
  assert.deepEqual(paid({ ...threeDays, terms }).lines.map(([, , amount]) => amount), [20_800n, 20_800n, 20_800n]);
});

test('only whole days of annual holidays within the period are paid', () => {
  const [other] = annual('2026-06-18');
  const leave = [...threeDays.leave, { ...other!, seconds: 0n }, ...annual('2026-06-22')];
  assert.equal(paid({ ...threeDays, leave }).gross, 104_000n);
  assert.match(refusal({ ...steady, leave: [{ ...other!, seconds: 14_400n }] }), /less than the day's hours/);
  const holiday = [{ ...other!, kind: 'public-holiday' as const }];
  assert.match(refusal({ ...threeDays, leave: holiday }), /public holiday entered on 2026-06-18, which is not one/);
});

test('a day that may or may not be worked has to be answered first, also between two holidays', () => {
  const leave = annual('2026-06-15');
  assert.match(refusal({ ...varying, leave }), /worked\?” for 2026-06-15/);
  const answers = new Map([[day('2026-06-15'), { working: true, seconds: 28_800n }]]);
  const taken = [before('2026-06-10')];
  assert.match(refusal({ ...varying, leave, answers, taken }), /worked\?” for 2026-06-11/);
});

test('a month with no agreed hours is not worked out', () => {
  const agreedWeek = { daysInHundredths: 500n, daySeconds: null, ...agreed };
  const month: RunRequest = { ...june, frequency: 'monthly', from: day('2026-06-01'), to: day('2026-06-30'), payDate: day('2026-06-30') };
  const terms = [{ ...steady.terms[0]!, payCycle: 'monthly' as const, agreedWeek }];
  assert.match(refusal({ ...steady, terms, leave: annual('2026-06-15') }, month), /more than four weeks/);
  const settledHours = [{ ...steady.terms[0]!, payCycle: 'monthly' as const }];
  const past = { ...steady.past, records: [{ id: 'o', date: day('2026-05-02'), overtime: true }] };
  assert.match(refusal({ ...steady, terms: settledHours, past, leave: annual('2026-06-15') }, month), /with recent overtime/);
});

test('a break of up to two weeks with no working day in it joins two holidays', () => {
  const free = (from: string, count: number) =>
    new Map(Array.from({ length: count }, (_, index) => [addDays(day(from), index), { working: false, seconds: 0n }] as const));
  const leave = annual('2026-06-15');
  const answers = new Map([[day('2026-06-15'), { working: true, seconds: 28_800n }], ...free('2026-05-31', 15)]);
  const may = weekFrom(day('2026-05-25'));
  const past = history(june.from, varyingGross, 56);
  const after = (date: string) => ({ ...varying, leave, answers, past, taken: [before(date, 0n, may)] });
  assert.equal(paid(after('2026-05-31')).lines.length, 1);
  assert.match(JSON.stringify(run(after('2026-05-31')), (_, value) => (typeof value === 'bigint' ? String(value) : value)), /"asAt":"2026-05-31"/);
  assert.deepEqual(asAtOf(after('2026-05-30')), [undefined]);
});

test('opening pay counts towards the record only when it reaches back far enough', () => {
  const opening = (periodStart: string) => ({
    periodStart: day(periodStart),
    periodEnd: day('2025-06-22'),
    earnedOn: day('2025-06-22'),
    amountCents: 100_000n,
    kind: 'time-worked' as const,
    contractual: true,
    regular: true,
  });
  const runs = history(june.from, () => 100_000n, 51).runs;
  const past = (periodStart: string) => ({ ...history(june.from, () => 0n, 0), runs, opening: [opening(periodStart)] });
  assert.ok('pays' in run({ ...threeDays, past: past('2025-06-16') }));
  assert.match(refusal({ ...threeDays, past: past('2025-06-17') }), /does not go back to 2025-06-16/);
});

test('a week whose days have changed leaves a balance that is not worked out', () => {
  const [first] = steady.terms;
  const later = (days: bigint) => ({ ...first!, dated: day('2026-03-02'), agreedWeek: { daysInHundredths: days, daySeconds: 28_800n, ...agreed } });
  assert.match(refusal({ ...threeDays, terms: [first!, later(300n)] }), /days of the agreed week changed/);
  assert.ok('pays' in run({ ...threeDays, terms: [first!, later(500n)] }));
});

const fourthWeek = day('2026-06-22');
const fifthWeek = weekFrom(day('2026-06-29'));
const firstWeek = weekFrom(fourthWeek);
const asAtOf = (...given: Parameters<typeof run>) => {
  const result = run(...given);
  assert.ok('pays' in result, JSON.stringify('refused' in result && result.refused));
  return result.pays[0]!.pay.lines.flatMap((line) => (line.kind === 'leave' ? [line.asAt] : []));
};
const paidInFirstWeek = (dates: string[], cents: bigint) => dates.map((date) => before(date, cents, firstWeek));
const gross = (weeksAt: number, recent: bigint, earlier: bigint) => (weeksBack: number) => (weeksBack <= weeksAt ? recent : earlier);

const raised = { ...steady.terms[0]!, dated: fifthWeek.from, rateCents: 3000n };
const second: Employed = {
  ...steady,
  terms: [...steady.terms, raised],
  leave: annual('2026-06-29', '2026-06-30'),
  hours: shifts('2026-07-01', '2026-07-02', '2026-07-03'),
  past: history(fifthWeek.from, gross(12, 104_000n, 100_000n), 53),
  taken: paidInFirstWeek(['2026-06-25', '2026-06-26'], 20_800n),
};

test('steady hours: the part of a holiday in the next pay period uses the figures of its start', () => {
  const first = { ...steady, leave: annual('2026-06-25', '2026-06-26'), hours: [], past: history(fourthWeek, gross(11, 104_000n, 100_000n)) };
  assert.deepEqual(paid(first, firstWeek).lines.map(([, , amount]) => amount), [20_800n, 20_800n]);
  assert.deepEqual(paid(second, fifthWeek).lines.map(([, , amount]) => amount), [20_800n, 20_800n]);
  assert.deepEqual(asAtOf(second, fifthWeek), ['2026-06-25', '2026-06-25']);
});

test('the rest of a holiday keeps the terms of its first day when they change before that period ends', () => {
  const terms = [...steady.terms, { ...raised, dated: day('2026-06-27') }];
  assert.deepEqual(paid({ ...second, terms }, fifthWeek).lines.map(([, , amount]) => amount), [20_800n, 20_800n]);
});

test('a holiday paid in two runs already takes its figures from the first of them', () => {
  const third = {
    ...second,
    past: history(fifthWeek.from, gross(12, 104_000n, 100_000n), 54),
    taken: [
      ...paidInFirstWeek(['2026-06-22', '2026-06-23', '2026-06-24', '2026-06-25', '2026-06-26'], 20_800n),
      before('2026-06-19', 20_800n, june),
    ],
  };
  assert.deepEqual(paid(third, fifthWeek).lines.map(([, , amount]) => amount), [20_800n, 20_800n]);
  assert.deepEqual(asAtOf(third, fifthWeek), ['2026-06-19', '2026-06-19']);
});

test('varying hours: a holiday split over two pay periods pays in all what it comes to as one', () => {
  const answers = new Map(
    ['2026-06-26', '2026-06-27', '2026-06-28', '2026-06-29'].map((date, index) => {
      const working = index === 0 || index === 3;
      return [day(date), { working, seconds: working ? 28_800n : 0n }] as const;
    }),
  );
  const earlier = (weeksBack: number) => (weeksBack === 1 ? 90_000n : weeksBack <= 5 ? 50_400n : 62_300n);
  const later = { ...varying, answers, leave: annual('2026-06-29'), past: history(fifthWeek.from, earlier, 53), taken: paidInFirstWeek(['2026-06-26'], 20_462n) };
  assert.deepEqual(paid(later, fifthWeek).lines, [['annual', '2026-06-29', 20_462n]]);
  const uneven = { ...later, taken: paidInFirstWeek(['2026-06-26'], 20_461n) };
  assert.deepEqual(paid(uneven, fifthWeek).lines, [['annual', '2026-06-29', 20_463n]]);
});

test('a day that may or may not be worked is answered before two days of a run count as one holiday', () => {
  const answered = [['2026-06-27', false], ['2026-06-28', false], ['2026-06-29', true], ['2026-07-01', true]] as const;
  const answers = new Map(answered.map(([date, working]) => [day(date), { working, seconds: working ? 28_800n : 0n }] as const));
  const later = { ...varying, answers, leave: annual('2026-06-29', '2026-07-01'), past: history(fifthWeek.from, varyingGross, 53), taken: paidInFirstWeek(['2026-06-26'], 20_462n) };
  assert.match(refusal(later, fifthWeek), /worked\?” for 2026-06-30/);
});

test('a separate holiday in the same run as the end of an earlier one is paid on the figures of its own period', () => {
  const both = { ...second, leave: annual('2026-06-29', '2026-07-02'), hours: shifts('2026-06-30', '2026-07-01', '2026-07-03') };
  assert.deepEqual(asAtOf(both, fifthWeek), ['2026-06-25', undefined]);
  assert.deepEqual(paid(both, fifthWeek).lines.map(([, , amount]) => amount), [20_800n, 24_000n]);
});

test('nothing is left to pay when the earlier days were paid the whole holiday', () => {
  const all = { ...second, taken: paidInFirstWeek(['2026-06-25', '2026-06-26'], 41_600n) };
  assert.deepEqual(paid(all, fifthWeek).lines.map(([, , amount]) => amount), [0n, 0n]);
});

test('the rest of a holiday is refused when the record does not carry it', () => {
  assert.match(refusal({ ...second, holidayPayAgreedOn: day('2026-06-29') }, fifthWeek), /made by 2026-06-25/);
  assert.match(refusal({ ...second, taken: paidInFirstWeek(['2026-06-25', '2026-06-26'], 50_000n) }, fifthWeek), /paid more for the start/);
  const { agreedWeek: _, ...unagreed } = steady.terms[0]!;
  const noWeek = [unagreed, raised];
  assert.match(refusal({ ...second, terms: noWeek }, fifthWeek), /agree no working week/);
  assert.match(refusal({ ...second, past: history(fifthWeek.from, gross(12, 104_000n, 100_000n), 51) }, fifthWeek), /does not go back to 2025-06-23/);
});
