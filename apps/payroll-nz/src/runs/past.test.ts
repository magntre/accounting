import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate as day } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { averageOf, holidayPayHistory, recordedEarned, recordedTaken, takenWhileLeftOut, uncounted, type Past } from './past.ts';

const of = { starts: day('2020-01-06'), switchesOn: day('2027-03-01'), from: day('2027-03-22') };

const opening = (periodStart: string, periodEnd: string, amountCents: bigint) => ({
  periodStart: day(periodStart),
  periodEnd: day(periodEnd),
  earnedOn: day(periodEnd),
  amountCents,
  kind: 'time-worked' as const,
  contractual: true,
  regular: true,
});

const past: Past = {
  opening: [opening('2026-06-01', '2026-06-07', 3_192_000n)],
  openingDays: Array.from({ length: 7 }, (_, index) => day(`2026-06-0${index + 1}`)),
  runs: [],
  records: [],
  leftOut: [],
};

const cents = (change: Partial<Past> = {}, when: Partial<typeof of> = {}) => {
  const result = averageOf({ ...past, ...change }, { ...of, ...when });
  return typeof result === 'string' ? result : result.minor;
};

test('average daily pay is the gross of the year before the period over the days worked or on paid leave in it', () => {
  assert.equal(cents(), 456_000n);
  assert.equal(cents({ opening: [...past.opening, opening('2026-03-16', '2026-03-22', 999n)] }), 456_000n);
  const run = { periodFrom: day('2027-03-15'), periodTo: day('2027-03-21'), paidOn: day('2027-03-23'), grossCents: 8_000n, extraCents: 0n, recordIds: ['h', 'l'], leaveDays: [day('2027-03-20')] };
  const records = [
    { id: 'h', date: day('2027-03-19') },
    { id: 'l', date: day('2027-03-19') },
  ];
  assert.equal(cents({ runs: [run], records }), 355_556n);
});

test('a pay period that began before the year counts whole, its pay and its days', () => {
  const straddling = {
    opening: [opening('2026-03-16', '2026-03-29', 10_000n)],
    openingDays: ['2026-03-16', '2026-03-24'].map(day),
  };
  assert.equal(cents(straddling), 5_000n);
  const earnedBefore = { ...straddling, opening: [{ ...straddling.opening[0]!, earnedOn: day('2026-03-20') }] };
  assert.equal(cents(earnedBefore), 5_000n);
});

test('a gap in the past is refused and named', () => {
  assert.match(String(cents({ opening: [] })), /no pay from before the switch/);
  assert.match(String(cents({ openingDays: [] })), /no days of work behind the pay of the period to 2026-06-07/);
  const also = (change: object) => ({ opening: [...past.opening, { ...opening('2026-07-06', '2026-07-12', 100n), ...change }] });
  assert.match(String(cents(also({ kind: 'paid-leave' }))), /no days of work behind the pay of the period to 2026-07-12/);
  assert.equal(cents(also({ amountCents: 0n })), 456_000n);
  assert.equal(typeof cents(also({ kind: 'other-pay' })), 'bigint');
  assert.match(String(cents({ records: [{ id: 'h', date: day('2027-03-02') }] })), /2027-03-02 are in no approved pay run/);
  assert.equal(cents({ records: [{ id: 'h', date: day('2026-03-22') }] }), 456_000n);
  assert.match(String(cents({ records: [{ id: 'h', date: day('2026-03-23') }] })), /in no approved pay run/);
  assert.throws(() => cents({}, { starts: day('2027-03-24') }), /no earnings to average/);
});

test('a period a person was left out of counts against what reaches into it, not against what came later', () => {
  const leftOut = (to: string) => ({ leftOut: [{ from: day('2026-03-02'), to: day(to), holidays: [] }] });
  assert.match(String(cents(leftOut('2026-03-23'))), /they were left out of the pay run for 2026-03-02 to 2026-03-23/);
  assert.equal(cents(leftOut('2026-03-22')), 456_000n);
  assert.match(String(holidayPayHistory({ ...past, ...leftOut('2026-03-22') }, of, day('2026-03-02'))), /they were left out/);
});

test('holidays taken in a period a person was left out of leave the balance of that kind uncounted', () => {
  const uncounted = { ...past, leftOut: [{ from: day('2025-03-03'), to: day('2025-03-09'), holidays: ['annual' as const] }] };
  assert.match(String(takenWhileLeftOut(uncounted, 'annual')), /annual holidays entered for 2025-03-03 to 2025-03-09/);
  assert.equal(takenWhileLeftOut(uncounted, 'alternative'), undefined);
  assert.equal(takenWhileLeftOut(past, 'annual'), undefined);
});

test('someone who started after the switch needs nothing from before it', () => {
  const run = { periodFrom: day('2027-03-08'), periodTo: day('2027-03-14'), paidOn: day('2027-03-16'), grossCents: 30_000n, extraCents: 0n, recordIds: [], leaveDays: [day('2027-03-10'), day('2027-03-11')] };
  assert.equal(cents({ opening: [], openingDays: [], runs: [run] }, { starts: day('2027-03-08') }), 15_000n);
});

test('holiday pay history reaches back past the year when holidays came due before it', () => {
  const longer = { ...past, opening: [opening('2026-02-02', '2026-02-08', 100n), opening('2026-03-16', '2026-03-29', 200n)], openingDays: ['2026-02-02', '2026-03-16'].map(day) };
  const amounts = (reaching?: string) => {
    const found = holidayPayHistory(longer, of, reaching ? day(reaching) : undefined);
    return typeof found === 'string' ? found : found.map(({ amount }) => amount.minor);
  };
  assert.deepEqual(amounts(), [200n]);
  assert.deepEqual(amounts('2026-02-02'), [100n, 200n]);
  assert.match(String(amounts('2026-01-05')), /does not go back to 2026-01-05/);
});

test('a period with its pay on record is counted as any other, and its hours are no longer missing', () => {
  const gap = { from: day('2027-03-08'), to: day('2027-03-14'), holidays: [] };
  const elsewhere = {
    paidOn: day('2027-03-16'),
    lines: [{ kind: 'time-worked' as const, amountCents: 8_000n, contractual: true, regular: true }],
    days: [{ date: day('2027-03-09'), day: 'worked' as const, hoursHundredths: 800 }],
    leave: [],
    publicHolidays: [],
  };
  const records = [{ id: 'h', date: day('2027-03-09') }];
  assert.match(String(cents({ leftOut: [gap], records })), /what they were paid for it is not on record/);
  assert.equal(cents({ leftOut: [{ ...gap, elsewhere }], records }), 400_000n);
  const sick = { ...elsewhere, leave: [{ date: day('2027-03-10'), kind: 'sick' as const }] };
  assert.equal(cents({ leftOut: [{ ...gap, elsewhere: sick }], records }), 355_556n);
  const unlisted = [...records, { id: 'u', date: day('2027-03-10'), overtime: false }];
  assert.match(String(cents({ leftOut: [{ ...gap, elsewhere }], records: unlisted })), /hours or leave of 2027-03-10 are in no approved pay run.*in the record of that pay/);
});

test('a record of pay elsewhere gives the leave taken and alternative holidays earned, and leaves annual and unapproved ones uncounted', () => {
  const record = {
    paidOn: day('2027-04-01'),
    lines: [],
    days: [],
    leave: [{ date: day('2027-03-23'), kind: 'sick' as const }, { date: day('2027-03-24'), kind: 'annual' as const }],
    publicHolidays: [
      { date: day('2027-03-26'), worked: true, alternativeOwed: true },
      { date: day('2027-03-29'), worked: false, alternativeOwed: false },
    ],
  };
  const entered = [{ date: day('2027-03-23'), kind: 'sick' as const }];
  const gaps = [{ employmentId: 'a', entered, elsewhere: record }, { employmentId: 'b', entered, elsewhere: undefined }];
  assert.deepEqual(recordedTaken(gaps, 'a'), entered);
  assert.deepEqual(recordedTaken(gaps, 'b'), []);
  assert.deepEqual(recordedEarned(gaps, 'a'), ['2027-03-26']);
  assert.deepEqual(uncounted(['alternative'], record, false), ['annual']);
  assert.deepEqual(uncounted([], { ...record, leave: [] }, true), ['alternative']);
});
