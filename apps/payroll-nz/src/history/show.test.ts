import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { showHistory } from './show.ts';

const cook = { employee: 'E1', role: 'Cook', starts: parseDate('2024-03-04') };
const employment = { ...cook, id: 'm1', ends: null, endReason: null, continuesId: null };
const paid = (end: string, amountCents: bigint, kind: 'time-worked' | 'reimbursement' = 'time-worked') => ({
  ...cook,
  periodStart: parseDate(end),
  periodEnd: parseDate(end),
  earnedOn: parseDate(end),
  kind,
  amountCents,
  contractual: true,
  regular: true,
});
const day = (date: string, sort: 'worked' | 'paid-leave' = 'worked') => ({ ...cook, date: parseDate(date), day: sort, workedSeconds: 28_800n });

test('the sums count gross earnings and days in the windows that end with the last pay period', () => {
  const payments = [
    paid('2025-09-30', 100n),
    paid('2025-10-01', 200n),
    paid('2026-09-02', 400n),
    paid('2026-09-03', 800n),
    paid('2026-09-30', 1600n),
    paid('2026-09-30', 3200n, 'reimbursement'),
  ];
  const days = [day('2025-10-01'), day('2025-10-02'), day('2026-09-30'), day('2026-09-30', 'paid-leave')];
  const lines = showHistory({ employments: [employment], payments, days, leave: [] }, 'E1', parseDate('2026-10-01'))!;
  assert.deepEqual(lines.slice(0, 7), [
    'switch date: 2026-10-01',
    '',
    'employment: Cook from 2024-03-04',
    'gross earnings in the 28 days to 2026-09-30: 24.00',
    'gross earnings in the 12 months to 2026-09-30: 30.00',
    'days worked or on paid leave in the 364 days to 2026-09-30: 2',
    'opening leave: none',
  ]);
});

test('an employment with nothing brought over says so', () => {
  assert.deepEqual(showHistory({ employments: [employment], payments: [], days: [], leave: [] }, 'E1', null), [
    'switch date: none',
    '',
    'employment: Cook from 2024-03-04',
    'opening leave: none',
    'opening pay: none',
    'opening days: none',
  ]);
});

test('a continued employment is summed with the one it continues', () => {
  const chef = { employee: 'E1', role: 'Chef', starts: parseDate('2026-09-01') };
  const later = { ...employment, ...chef, id: 'm2', continuesId: 'm1' };
  const payments = [paid('2026-08-31', 100n), { ...paid('2026-09-30', 200n), ...chef }];
  const days = [day('2026-08-31'), { ...day('2026-09-30'), ...chef }];
  const lines = showHistory({ employments: [employment, later], payments, days, leave: [] }, 'E1', null)!;
  assert.equal(lines[5], 'days worked or on paid leave in the 364 days to 2026-09-30: 2');
  assert.deepEqual(lines.slice(2, 5), [
    'employment: Cook from 2024-03-04, continued as Chef from 2026-09-01',
    'gross earnings in the 28 days to 2026-09-30: 2.00',
    'gross earnings in the 12 months to 2026-09-30: 3.00',
  ]);
});

test('each section lists its rows as the list commands write them', () => {
  const leave = {
    ...cook,
    annualSince: parseDate('2026-03-04'),
    annualMoved: 'none',
    annualHundredths: 1250n,
    advanceHundredths: 0n,
    cashedUpHundredths: 500n,
    sickSince: parseDate('2025-09-04'),
    sickMoved: 'none',
    sickHundredths: null,
    alternativeHundredths: 100n,
    unpaidWeeksAgreed: 0n,
    unpaidWeeksOther: 2n,
  };
  const recorded = { employments: [employment], payments: [paid('2026-09-30', 12345n)], days: [day('2026-09-30')], leave: [leave] };
  assert.deepEqual(showHistory(recorded, 'E1', null)!.slice(6), [
    'employee,role,start,annual_since,annual_moved,annual_days,advance_days,cashed_up_days,sick_since,sick_moved,sick_days,alternative_days,unpaid_weeks_agreed,unpaid_weeks_other',
    'E1,Cook,2024-03-04,2026-03-04,none,12.5,none,5,2025-09-04,none,none,1,none,2',
    'employee,role,start,period_start,period_end,earned_on,kind,amount,contractual,regular',
    'E1,Cook,2024-03-04,2026-09-30,2026-09-30,2026-09-30,time-worked,123.45,yes,yes',
    'employee,role,start,date,day,hours',
    'E1,Cook,2024-03-04,2026-09-30,worked,8',
  ]);
});

test('nothing of another employee is shown', () => {
  const other = { employee: 'E2' };
  const recorded = {
    employments: [employment, { ...employment, ...other, id: 'm2' }],
    payments: [{ ...paid('2026-09-30', 100n), ...other }],
    days: [{ ...day('2026-09-30'), ...other }],
    leave: [
      {
        ...cook,
        ...other,
        annualSince: parseDate('2026-03-04'),
        annualMoved: 'none',
        annualHundredths: 100n,
        advanceHundredths: 0n,
        cashedUpHundredths: 0n,
        sickSince: parseDate('2025-09-04'),
        sickMoved: 'none',
        sickHundredths: 100n,
        alternativeHundredths: 0n,
        unpaidWeeksAgreed: 0n,
        unpaidWeeksOther: 0n,
      },
    ],
  };
  assert.deepEqual(showHistory(recorded, 'E1', null)!.slice(2), [
    'employment: Cook from 2024-03-04',
    'opening leave: none',
    'opening pay: none',
    'opening days: none',
  ]);
  assert.equal(showHistory(recorded, 'E3', null), undefined);
});
