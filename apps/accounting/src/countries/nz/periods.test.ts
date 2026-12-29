import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { TaxSettings } from '../tax.ts';
import { checkSettings, periodOf } from './periods.ts';

const sixMonthly: TaxSettings = {
  registered: true,
  basis: 'payments',
  filingMonths: 6,
  cycleEndMonth: 3,
  balanceMonth: 3,
  rounding: 'per_line',
};
const twoMonthly = { ...sixMonthly, filingMonths: 2, cycleEndMonth: 6, balanceMonth: 6 };
const monthly = { ...sixMonthly, filingMonths: 1 };

function refusal(result: unknown): string | undefined {
  return (result as { refused?: { code: string }[] } | undefined)?.refused?.[0]?.code;
}

function period(value: string, settings: TaxSettings, registeredOn = '2020-01-01') {
  const { start, end, due } = periodOf(value, settings, registeredOn) as Record<string, string>;
  return [start, end, due];
}

test('GST Act ss 15, 15B: periods of 6, 2 and 1 months aligned with the balance date', () => {
  assert.deepEqual(period('2027-04-01', sixMonthly), ['2027-04-01', '2027-09-30', '2027-10-28']);
  assert.deepEqual(period('2027-09-30', sixMonthly), ['2027-04-01', '2027-09-30', '2027-10-28']);
  assert.deepEqual(period('2027-12-15', twoMonthly), ['2027-11-01', '2027-12-31', '2028-01-28']);
  assert.deepEqual(period('2028-02-10', monthly), ['2028-02-01', '2028-02-29', '2028-03-28']);
  assert.deepEqual(period('2027-07-31', { ...twoMonthly, cycleEndMonth: 12 }), ['2027-07-01', '2027-08-31', '2027-09-28']);
});

test('GST Act s 16(2): due the 28th of the next month, 15 January after November, 7 May after March', () => {
  assert.deepEqual(period('2027-01-05', sixMonthly), ['2026-10-01', '2027-03-31', '2027-05-07']);
  assert.deepEqual(period('2027-11-30', monthly), ['2027-11-01', '2027-11-30', '2028-01-15']);
  assert.deepEqual(period('2027-12-01', monthly), ['2027-12-01', '2027-12-31', '2028-01-28']);
});

test('the first period starts on the day of registration', () => {
  assert.deepEqual(period('2027-05-20', sixMonthly, '2027-05-10'), ['2027-05-10', '2027-09-30', '2027-10-28']);
  assert.equal(period('2027-05-10', sixMonthly, '2027-05-10')[0], '2027-05-10');
  assert.equal(refusal(periodOf('2027-05-09', sixMonthly, '2027-05-10')), 'not-registered');
  assert.equal(refusal(periodOf('2027-05-20', { ...sixMonthly, registered: false }, '2027-05-10')), 'not-registered');
});

test('the settings that are built are accepted and the rest refused', () => {
  for (const settings of [sixMonthly, twoMonthly, monthly, { ...sixMonthly, registered: false }]) {
    assert.equal(checkSettings(settings), undefined);
  }
  assert.equal(refusal(checkSettings({ ...sixMonthly, basis: 'invoice' })), 'not-built');
  assert.equal(refusal(checkSettings({ ...sixMonthly, basis: 'hybrid' })), 'not-built');
  assert.equal(refusal(checkSettings({ ...sixMonthly, rounding: 'per_total' })), 'not-built');
  assert.equal(refusal(checkSettings({ ...sixMonthly, filingMonths: 3 })), 'filing-months');
  assert.equal(refusal(checkSettings({ ...sixMonthly, cycleEndMonth: 13 })), 'month');
  assert.equal(refusal(checkSettings({ ...sixMonthly, balanceMonth: 6 })), 'not-built');
});

test('GST Act s 15D: a change of periods is taken where an old period ends', () => {
  const to = { ...sixMonthly, filingMonths: 2 };
  assert.equal(checkSettings(to, { from: sixMonthly, startsOn: '2027-04-01' }), undefined);
  assert.equal(refusal(checkSettings(to, { from: sixMonthly, startsOn: '2027-06-01' })), 'not-built');
  assert.equal(checkSettings(sixMonthly, { from: monthly, startsOn: '2027-06-01' }), undefined);
  assert.equal(refusal(checkSettings({ ...to, registered: false }, { from: to, startsOn: '2027-04-01' })), 'not-built');
  assert.equal(refusal(checkSettings(to, { from: { ...sixMonthly, basis: 'invoice' }, startsOn: '2027-04-01' })), 'not-built');
  assert.equal(checkSettings(to, { from: { ...to, registered: false }, startsOn: '2027-06-17' }), undefined);
});

test('GST Act s 15B(4): a period the next settings start inside ends the day before, and is due from that end', () => {
  assert.deepEqual(periodOf('2027-05-09', sixMonthly, '2026-04-01', '2027-07-01'), { start: '2027-04-01', end: '2027-06-30', due: '2027-07-28' });
  assert.deepEqual(periodOf('2027-05-09', sixMonthly, '2026-04-01', '2027-10-01'), { start: '2027-04-01', end: '2027-09-30', due: '2027-10-28' });
});
