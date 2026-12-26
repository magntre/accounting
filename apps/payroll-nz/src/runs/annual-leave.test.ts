import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, parseDate as day, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { assembleRun, type Employed, type RunRequest } from './assemble.ts';

const weekFrom = (from: CalendarDate): RunRequest => ({
  frequency: 'weekly',
  from,
  to: addDays(from, 6),
  payDate: addDays(from, 8),
  anniversaryDayInPeriod: false,
});

const june = weekFrom(day('2026-06-15'));

const weeksBefore = (from: CalendarDate, gross: (weeksBack: number) => bigint, weeks = 52) =>
  Array.from({ length: weeks }, (_, index) => ({
    periodFrom: addDays(from, -7 * (index + 1)),
    periodTo: addDays(from, -7 * index - 1),
    grossCents: gross(index + 1),
    recordIds: [],
    leaveDays: [],
  }));

const history = (from: CalendarDate, gross: (weeksBack: number) => bigint, weeks?: number) => ({
  opening: [],
  openingDays: [],
  records: [],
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
      workPattern: 'mon=8 tue=8 wed=8 thu=8 fri=8',
      agreedWeek: { daysInHundredths: 500n, dayHundredths: 800n, ...agreed },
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
      workPattern: 'not-specified',
      agreedWeek: { daysInHundredths: 300n, dayHundredths: null, ...agreed },
    },
  ],
  past: history(june.from, varyingGross),
};

const annual = (...dates: string[]) => dates.map((date) => ({ id: `l${date}`, date: day(date), kind: 'annual' as const, approved: true, hundredths: 800n }));
const shifts = (...dates: string[]) =>
  dates.map((date) => ({ id: `h${date}`, date: day(date), ordinaryHundredths: 800n, overtimeHundredths: 0n, approved: true }));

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

test('varying hours: two days are paid at average weekly earnings, rounded once', () => {
  const answers = new Map(['2026-06-15', '2026-06-16'].map((date) => [day(date), { working: true, hundredths: 800n }]));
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
  assert.match(refusal({ ...threeDays, continues: true }), /continues an earlier employment/);
  assert.match(refusal({ ...threeDays, past: history(june.from, steadyGross, 51) }), /does not go back to 2025-06-16/);
  assert.match(refusal({ ...threeDays, hours: shifts('2026-06-15') }), /part days/);
});

test('annual holidays beyond what was earned or brought over are refused', () => {
  assert.match(refusal({ ...threeDays, starts: day('2025-07-07'), past: history(june.from, steadyGross) }), /before they are earned/);
  const used = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ kind: 'annual' as const, date: day(`2026-03-${String(index + 2).padStart(2, '0')}`) }));
  assert.ok('pays' in run({ ...threeDays, taken: used(17) }), 'the last days left');
  assert.match(refusal({ ...threeDays, taken: used(18) }), /annual holidays on 2026-06-17 before they are earned, or more than are left/);
  const switched = day('2026-05-04');
  const opening = { sickSince: null, sickHundredths: null, alternativeHundredths: 0n, annualSince: day('2026-01-06'), advanceHundredths: 0n };
  assert.match(refusal(threeDays, june, switched), /no opening leave/);
  const none = { annualSince: null, annualHundredths: 0n, advanceHundredths: 0n };
  const brought = { ...threeDays, openingLeave: none as Employed['openingLeave'] };
  assert.match(refusal(brought, june, switched), /earned no annual holidays at the switch/);
  assert.match(refusal({ ...threeDays, openingLeave: { ...opening, annualHundredths: 200n } }, june, switched), /more than are left/);
  assert.match(refusal({ ...threeDays, openingLeave: { ...opening, annualHundredths: 2000n, advanceHundredths: 100n } }, june, switched), /in advance/);
});

test('annual holidays with only days off between them are one holiday, which another run cannot yet continue', () => {
  const taken = (date: string) => [{ kind: 'annual' as const, date: day(date) }];
  assert.match(refusal({ ...threeDays, taken: taken('2026-06-12') }), /one holiday with those of 2026-06-12/);
  assert.match(refusal({ ...threeDays, taken: taken('2026-06-22'), leave: annual('2026-06-19'), hours: [] }), /one holiday with those of 2026-06-22/);
  assert.ok('pays' in run({ ...threeDays, taken: taken('2026-06-11') }));
});

test('an amount that does not share out evenly leaves what is over on the last day', () => {
  const terms = [{ ...steady.terms[0]!, rateCents: 2601n, agreedWeek: { daysInHundredths: 500n, dayHundredths: 725n, ...agreed } }];
  const lines = paid({ ...threeDays, terms, past: history(june.from, () => 90_000n) }).lines;
  assert.deepEqual(lines.map(([, , amount]) => amount), [18_857n, 18_857n, 18_859n]);
});

test('only whole days of annual holidays within the period are paid', () => {
  const [other] = annual('2026-06-18');
  const leave = [...threeDays.leave, { ...other!, hundredths: 0n }, ...annual('2026-06-22')];
  assert.equal(paid({ ...threeDays, leave }).gross, 104_000n);
  assert.match(refusal({ ...steady, leave: [{ ...other!, hundredths: 400n }] }), /less than the day's hours/);
  const holiday = [{ ...other!, kind: 'public-holiday' as const }];
  assert.match(refusal({ ...threeDays, leave: holiday }), /public holiday entered on 2026-06-18, which is not one/);
});

test('a day that may or may not be worked has to be answered first, also between two holidays', () => {
  const leave = annual('2026-06-15');
  assert.match(refusal({ ...varying, leave }), /say first whether 2026-06-15/);
  const answers = new Map([[day('2026-06-15'), { working: true, hundredths: 800n }]]);
  const taken = [{ kind: 'annual' as const, date: day('2026-06-10') }];
  assert.match(refusal({ ...varying, leave, answers, taken }), /say first whether 2026-06-11/);
});

test('a month with no agreed hours is not worked out', () => {
  const agreedWeek = { daysInHundredths: 500n, dayHundredths: null, ...agreed };
  const month: RunRequest = { ...june, frequency: 'monthly', from: day('2026-06-01'), to: day('2026-06-30'), payDate: day('2026-06-30') };
  const terms = [{ ...steady.terms[0]!, payCycle: 'monthly' as const, agreedWeek }];
  assert.match(refusal({ ...steady, terms, leave: annual('2026-06-15') }, month), /more than four weeks/);
});

test('a break of up to two weeks with no working day in it joins two holidays', () => {
  const free = (from: string, count: number) =>
    new Map(Array.from({ length: count }, (_, index) => [addDays(day(from), index), { working: false, hundredths: 0n }] as const));
  const leave = annual('2026-06-15');
  const answers = new Map([[day('2026-06-15'), { working: true, hundredths: 800n }], ...free('2026-05-31', 15)]);
  const after = (date: string) => ({ ...varying, leave, answers, taken: [{ kind: 'annual' as const, date: day(date) }] });
  assert.match(refusal(after('2026-05-31')), /one holiday with those of 2026-05-31/);
  assert.ok('pays' in run(after('2026-05-30')), 'fifteen days apart are two holidays');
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
  const later = (days: bigint) => ({ ...first!, dated: day('2026-03-02'), agreedWeek: { daysInHundredths: days, dayHundredths: 800n, ...agreed } });
  assert.match(refusal({ ...threeDays, terms: [first!, later(300n)] }), /days of the agreed week changed/);
  assert.ok('pays' in run({ ...threeDays, terms: [first!, later(500n)] }));
});
