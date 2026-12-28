import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { OnRecord } from '../days/rules.ts';
import { isSensitive, leaveKinds, refusedEntry, shownAs, type Entry, type Kind } from './rules.ts';

const day = parseDate;
const entry: Entry = { employmentId: 'e', date: day('2027-05-03'), kind: 'annual', takenSeconds: 28_800n };
const onRecord: OnRecord = {
  today: day('2027-04-01'),
  switchesOn: day('2027-04-01'),
  employment: { starts: day('2027-01-11'), ends: null },
  current: undefined,
};

const code = (change: Partial<Entry> = {}) => refusedEntry({ ...entry, ...change }, onRecord)?.refused[0]!.code;

test('leave is asked for ahead, and keeps to the rules of a day', () => {
  assert.equal(code(), undefined);
  assert.equal(code({ takenSeconds: 0n }), 'no_hours');
  assert.equal(code({ takenSeconds: 86_460n }), 'bad_hours');
  assert.equal(code({ takenSeconds: 26_388n }), 'not_whole_minutes');
  assert.equal(code({ takenSeconds: -60n }), 'bad_hours');
  assert.equal(code({ date: day('2027-03-31') }), 'before_switch');
  assert.equal(code({ replaces: 'gone' }), 'not_current');
  assert.equal(code({ kind: 'jury' as Kind }), 'unknown_kind');
});

test('those who may not see sensitive leave are told only that family violence leave is for an owner', () => {
  assert.deepEqual(leaveKinds.filter(isSensitive), ['family-violence']);
  const listed = { id: 'l', employmentId: 'e', employee: 'E1', role: 'Chef', date: day('2027-05-03') };
  const told = { takenSeconds: 28_800n, enteredBy: 'u', corrects: false, approvedBy: 'o' };
  for (const kind of leaveKinds) {
    const record = { ...listed, ...told, kind };
    assert.deepEqual(shownAs(record, true), record);
    assert.deepEqual(shownAs(record, false), isSensitive(kind) ? { ...listed, kind: 'for-owner' } : record);
  }
});
