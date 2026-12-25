import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../run/dates.ts';
import { bereavementDays, paidLeaveBalance, type PaidLeave } from './paid-leave.ts';

const days = (...dates: string[]) => dates.map(parseDate);
const run = (from: number, count: number, month: string) =>
  Array.from({ length: count }, (_, index) => `${month}-${String(from + index).padStart(2, '0')}`);

function balance(on: string, changes: Partial<PaidLeave> = {}) {
  return paidLeaveBalance({
    employedSince: parseDate('2025-08-31'),
    leavePayPeriodStartsOn: parseDate('2027-06-07'),
    kind: 'sick',
    on: parseDate(on),
    daysTakenOn: [],
    ...changes,
  });
}

test('ten days arrive six months after starting and each year after', () => {
  assert.deepEqual(balance('2026-02-28'), { days: 0n, nextEntitlementOn: '2026-03-01' });
  assert.deepEqual(balance('2026-03-01'), { days: 10n, nextEntitlementOn: '2027-03-01' });
  assert.deepEqual(balance('2028-03-01'), { days: 20n, nextEntitlementOn: '2029-03-01' });
});

test('sick leave carries over up to ten days and family violence leave none', () => {
  const daysTakenOn = days(...run(1, 7, '2026-03'), ...run(2, 2, '2027-03'));
  assert.equal(balance('2027-02-28', { daysTakenOn }).days, 3n);
  assert.equal(balance('2027-03-01', { daysTakenOn }).days, 13n);
  assert.equal(balance('2027-06-01', { daysTakenOn }).days, 11n);
  assert.equal(balance('2028-03-01', { daysTakenOn }).days, 20n);
  assert.equal(balance('2027-06-01', { daysTakenOn, kind: 'familyViolence' }).days, 8n);
});

test('an opening history carries the last entitlement on from its own date', () => {
  const lastEntitlement = { from: parseDate('2027-04-01'), days: 14n };
  const daysTakenOn = days(...run(1, 8, '2027-05'));
  assert.deepEqual(balance('2027-06-01', { lastEntitlement, daysTakenOn }), { days: 6n, nextEntitlementOn: '2028-04-01' });
  assert.equal(balance('2028-04-01', { lastEntitlement, daysTakenOn }).days, 16n);
});

test('a day counts from the date it is taken and in the year that date falls in', () => {
  const daysTakenOn = days('2026-03-01', '2027-03-01');
  assert.equal(balance('2026-03-01', { daysTakenOn }).days, 9n);
  assert.equal(balance('2027-02-28', { daysTakenOn }).days, 9n);
  assert.equal(balance('2027-03-01', { daysTakenOn }).days, 18n);
  assert.equal(balance('2026-06-01', { daysTakenOn: days('2026-07-01') }).days, 10n);
  assert.throws(() => balance('2027-06-01', { leavePayPeriodStartsOn: parseDate('2021-07-23'), employedSince: parseDate('2020-01-01') }), {
    code: 'no-rules-for-date',
  });
});

test('leave before it is due is refused, and a history that cannot be right is not used', () => {
  assert.throws(() => balance('2026-06-01', { daysTakenOn: days('2026-02-27') }), { code: 'leave-in-advance' });
  assert.throws(() => balance('2026-06-01', { daysTakenOn: days(...run(1, 11, '2026-03')) }), { code: 'leave-in-advance' });
  assert.throws(() => balance('2027-06-01', { daysTakenOn: days(...run(1, 21, '2027-03')) }), { code: 'leave-in-advance' });
  const lastEntitlement = { from: parseDate('2027-04-01'), days: 10n };
  for (const wrong of [
    { daysTakenOn: days('2027-05-03', '2027-05-03') },
    { lastEntitlement, daysTakenOn: days('2027-03-31') },
    { lastEntitlement, on: parseDate('2027-03-31') },
    { lastEntitlement: { ...lastEntitlement, days: 21n } },
    { lastEntitlement: { ...lastEntitlement, days: -1n } },
    { lastEntitlement: { ...lastEntitlement, days: 11n }, kind: 'familyViolence' as const },
  ]) {
    assert.throws(() => balance('2027-06-01', wrong), { code: 'invalid-leave' });
  }
});

test('bereavement leave is three days for each death the Act lists and one for another', () => {
  const leave = (on: string, listedInTheAct: bigint, acceptedByTheEmployer: bigint) =>
    bereavementDays({
      employedSince: parseDate('2027-01-15'),
      leavePayPeriodStartsOn: parseDate('2027-07-12'),
      on: parseDate(on),
      listedInTheAct,
      acceptedByTheEmployer,
    });
  assert.equal(leave('2027-07-15', 2n, 1n), 7n);
  assert.throws(() => leave('2027-07-14', 1n, 0n), { code: 'leave-in-advance' });
  assert.throws(() => leave('2027-07-15', -1n, 0n), { code: 'invalid-leave' });
  assert.throws(() => leave('2027-07-15', 0n, -1n), { code: 'invalid-leave' });
});

test('a month without the starting day completes the day after, for bereavement leave and a leap-day history too', () => {
  const bereaved = (on: string) =>
    bereavementDays({
      employedSince: parseDate('2025-08-31'),
      leavePayPeriodStartsOn: parseDate('2026-02-23'),
      on: parseDate(on),
      listedInTheAct: 1n,
      acceptedByTheEmployer: 0n,
    });
  assert.throws(() => bereaved('2026-02-28'), { code: 'leave-in-advance' });
  assert.equal(bereaved('2026-03-01'), 3n);
  const lastEntitlement = { from: parseDate('2028-02-29'), days: 10n };
  assert.equal(balance('2029-02-28', { lastEntitlement }).nextEntitlementOn, '2029-03-01');
  assert.equal(balance('2029-03-01', { lastEntitlement }).days, 20n);
});
