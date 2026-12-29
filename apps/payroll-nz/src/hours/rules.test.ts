import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { refusedEntry, type Entry } from './rules.ts';
import { refusedOwnEntry, type OnRecord } from '../days/rules.ts';

const day = parseDate;

const entry: Entry = {
  employmentId: 'chef',
  date: day('2027-05-04'),
  ordinarySeconds: 28_800n,
  overtimeSeconds: 1800n,
};

const onRecord: OnRecord = {
  today: day('2027-05-04'),
  switchesOn: day('2027-05-01'),
  employment: { starts: day('2027-01-11'), ends: null },
  current: undefined,
};

const code = (change: Partial<Entry>, known: Partial<OnRecord> = {}) =>
  refusedEntry({ ...entry, ...change }, { ...onRecord, ...known })?.refused[0]!.code;

test('a day of an employment may be entered once, and corrected from what is current', () => {
  assert.equal(code({}), undefined);
  assert.equal(code({ date: day('2027-05-01') }), undefined);
  assert.equal(code({}, { switchesOn: undefined }), undefined);
  assert.equal(code({}, { current: 'first' }), 'already_entered');
  assert.equal(code({ replaces: 'first' }, { current: 'first' }), undefined);
  assert.equal(code({ replaces: 'first' }, { current: 'second' }), 'not_current');
  assert.equal(code({ replaces: 'first' }), 'not_current');
});

test('a correction may take a day away, and a first entry holds hours', () => {
  const none = { ordinarySeconds: 0n, overtimeSeconds: 0n };
  assert.equal(code(none), 'no_hours');
  assert.equal(code({ ...none, replaces: 'first' }, { current: 'first' }), undefined);
});

test('a day outside the employment may still be taken off, and nothing else', () => {
  const ended = { current: 'first', employment: { starts: day('2027-01-11'), ends: day('2027-05-03') } };
  assert.equal(code({ replaces: 'first', ordinarySeconds: 0n, overtimeSeconds: 0n }, ended), undefined);
  assert.equal(code({ replaces: 'first' }, ended), 'not_employed');
});

test('a day holds at most 24 hours and none below zero', () => {
  assert.equal(code({ ordinarySeconds: 84_600n }), undefined);
  assert.equal(code({ ordinarySeconds: 84_660n }), 'bad_hours');
  assert.equal(code({ ordinarySeconds: 26_388n }), 'not_whole_minutes');
  assert.equal(code({ ordinarySeconds: -60n }), 'bad_hours');
  assert.equal(code({ overtimeSeconds: -60n }), 'bad_hours');
});

test('only a day worked so far, inside the employment and from the switch on, is entered', () => {
  assert.equal(code({ date: day('2027-05-05') }), 'future_date');
  assert.equal(code({ date: day('2027-04-30') }), 'before_switch');
  assert.equal(code({ date: day('2027-01-10') }, { switchesOn: undefined }), 'not_employed');
  assert.equal(code({}, { employment: { starts: day('2027-01-11'), ends: day('2027-05-03') } }), 'not_employed');
  assert.equal(code({}, { employment: { starts: day('2027-05-04'), ends: day('2027-05-04') } }), undefined);
  assert.equal(code({}, { employment: undefined }), 'unknown_employment');
});

test('nobody approves their own entry while another user may', () => {
  const own = { approver: 'a', enteredBy: 'a' };
  assert.equal(refusedOwnEntry({ ...own, othersMayApprove: true })?.refused[0]!.code, 'own_entry');
  assert.equal(refusedOwnEntry({ ...own, othersMayApprove: false }), undefined);
  assert.equal(refusedOwnEntry({ approver: 'a', enteredBy: 'b', othersMayApprove: true }), undefined);
});
