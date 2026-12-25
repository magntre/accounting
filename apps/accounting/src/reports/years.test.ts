import assert from 'node:assert/strict';
import { test } from 'node:test';
import { yearStart } from './years.ts';

const march = [{ startsOn: '2025-04-01', balanceMonth: 3 }];

test('a year starts the day after the balance date before it', () => {
  assert.equal(yearStart('2027-04-01', march), '2027-04-01');
  assert.equal(yearStart('2028-03-31', march), '2027-04-01');
  assert.equal(yearStart('2028-02-29', march), '2027-04-01');
  assert.equal(yearStart('2027-12-31', [{ startsOn: '2025-04-01', balanceMonth: 6 }]), '2027-07-01');
  assert.equal(yearStart('2027-05-10', [{ startsOn: '2025-04-01', balanceMonth: 12 }]), '2027-01-01');
  assert.equal(yearStart('2020-05-10', march), '2020-04-01');
});

test('a change of balance date makes one short year', () => {
  const changed = [...march, { startsOn: '2027-04-01', balanceMonth: 6 }];
  assert.equal(yearStart('2027-03-31', changed), '2026-04-01');
  assert.equal(yearStart('2027-05-01', changed), '2027-04-01');
  assert.equal(yearStart('2027-07-01', changed), '2027-07-01');
});
