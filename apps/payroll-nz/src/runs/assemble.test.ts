import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate as day } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { assembleRun, type Employed, type RunFacts, type RunRequest } from './assemble.ts';

const week: RunRequest = {
  frequency: 'weekly',
  from: day('2027-03-01'),
  to: day('2027-03-07'),
  payDate: day('2027-03-10'),
  anniversaryDayInPeriod: false,
};

const shift = (date: string, hundredths = 800n) => ({
  id: `h${date}`,
  date: day(date),
  ordinaryHundredths: hundredths,
  overtimeHundredths: 0n,
  approved: true,
});

const cook: Employed = {
  id: 'e1',
  employee: 'E01',
  role: 'Cook',
  starts: day('2027-02-01'),
  ends: null,
  bornOn: day('1990-01-01'),
  terms: [{ dated: day('2027-02-01'), rateCents: 3000n, ratePer: 'hour', payCycle: 'weekly', workPattern: 'mon=8 tue=8 wed=8 thu=8 fri=8' }],
  declarations: [{ received: day('2027-02-01'), taxCode: 'M', kiwisaver: 'member', rate: '4', esctCents: 6_000_000n }],
  hours: ['2027-03-01', '2027-03-02', '2027-03-03'].map((date) => shift(date)),
  leave: [],
  answers: new Map(),
  past: { opening: [], openingDays: [], runs: [], records: [] },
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
  assert.match(refusal({ leave: [{ id: 'l', date: day('2027-03-04'), kind: 'sick', approved: true }] }), /leave pay yet/);
  assert.match(refusal({ leave: [{ id: 'l', date: day('2027-03-04'), kind: 'unpaid', approved: false }] }), /waiting for approval/);
  assert.match(refusal({ hours: [], terms: [{ ...cook.terms[0]!, ratePer: 'year' }] }), /not paid by the hour/);
  assert.match(refusal({ hours: [{ ...first!, overtimeHundredths: 100n }] }), /overtime/);
  assert.match(refusal({ hours: [shift('2027-03-01', 733n)] }), /steps of 0\.05/);
  assert.match(refusal({ ends: day('2027-03-07') }), /final pay/);
  for (const payCycle of ['weekly', 'monthly'] as const) {
    assert.match(refusal({ terms: [...cook.terms, { ...cook.terms[0]!, dated: day('2027-03-03'), payCycle }] }), /change within/);
  }
  assert.match(refusal({ terms: [{ ...cook.terms[0]!, ratePer: 'year' }] }), /by the hour/);
  assert.match(refusal({ terms: [] }), /no terms/);
  assert.match(refusal({ declarations: [] }), /no tax code declaration/);
  assert.match(refusal({ terms: [{ ...cook.terms[0]!, rateCents: 100n }] }), /E01 as Cook: .*minimum wage/i);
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
  assert.deepEqual(both({ ...other, terms: [] }), { refused: ['E02 as Cook: has no terms of employment on record'] });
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

test('terms from the first day of the period apply to it, and terms from its last day change within it', () => {
  const from = (dated: string) => run({ terms: [...cook.terms, { ...cook.terms[0]!, dated: day(dated), rateCents: 3100n }] });
  const first = from('2027-03-01');
  assert.ok('pays' in first, JSON.stringify('refused' in first && first.refused));
  assert.equal(first.pays[0]!.pay.gross.minor, 74_400n);
  const last = from('2027-03-07');
  assert.match('refused' in last ? last.refused.join() : '', /change within/);
});

test('employment on the first or last day counts, later terms do not, and a period over new year sees both years', () => {
  assert.match(refusal({ ends: week.from }), /final pay/);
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
  assert.match('refused' in later ? later.refused.join() : '', /change within/);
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
  assert.match(refusal({ hours: fourDays, leave: [{ ...entered, kind: 'sick' }] }, easter, { today: day('2027-03-29') }), /leave pay yet/);
});

test('without fixed days a public holiday needs a confirmed answer, and hours where the terms set none', () => {
  const refusedFor = (change: Partial<Employed>) =>
    refusal({ hours: fourDays, terms: varying, ...change }, easter, { today: day('2027-03-29') });
  assert.match(refusedFor({}), /E01 as Cook: say first whether 2027-03-26/);
  assert.match(refusedFor({ answers: new Map([[goodFriday, { working: true }]]) }), /say first what its hours would be/);
  const fridaysOff = [{ ...cook.terms[0]!, workPattern: 'mon=8 tue=8 wed=8 thu=8' }];
  assert.match(refusedFor({ terms: fridaysOff, answers: new Map([[goodFriday, { working: true }]]) }), /say first what its hours would be/);
  assert.equal(overEaster({ terms: varying, answers: new Map([[goodFriday, { working: false }]]) }).gross, 96_000n);
  const worked = { terms: varying, hours: [...fourDays, shift('2027-03-26')] };
  assert.deepEqual(overEaster({ ...worked, answers: new Map([[goodFriday, { working: false }]]) }).alternativeDates, []);
  assert.deepEqual(overEaster({ ...worked, answers: new Map([[goodFriday, { working: true }]]) }).alternativeDates, [goodFriday]);
});

test('a holiday is paid the confirmed hours at the rate, or average daily pay from the year before the period', () => {
  const said = (answer: { hundredths?: bigint; average?: boolean }) => new Map([[goodFriday, { working: true, ...answer }]]);
  assert.equal(overEaster({ terms: varying, answers: said({ hundredths: 400n }) }).gross, 108_000n);
  assert.equal(overEaster({ answers: said({ hundredths: 400n }) }).gross, 108_000n);
  const past = {
    ...cook.past,
    runs: [{ periodFrom: day('2027-03-15'), periodTo: day('2027-03-21'), grossCents: 100_000n, recordIds: ['r'], leaveDays: [day('2027-03-19')] }],
    records: [{ id: 'r', date: day('2027-03-18') }],
  };
  const averaged = { terms: varying, answers: said({ hundredths: 800n, average: true }), past, starts: day('2027-03-01') };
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
  assert.match(refusal({ terms, hours: fourDays }, easter, { today: day('2027-03-29') }), /steps of 0\.05/);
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
  assert.match(refusal({ ...sinceLastYear, hours, terms: [{ ...sinceLastYear.terms[0]!, workPattern: 'not-specified' }] }, summer, facts), /say first whether 2026-12-26/);
  assert.match(refusal({}, { anniversaryDayInPeriod: true }), /anniversary day/);
});
