import assert from 'node:assert/strict';
import { test } from 'node:test';
import { datesOf, filledFrom, offWithoutLeave, recordingOf, startOf, summaryOf, takingBack, type Fields, type ToRecord } from './paid.ts';

const view = {
  employmentId: 'e',
  name: 'Sam Sample',
  role: 'Cook',
  from: '2027-04-26',
  to: '2027-05-02',
  today: '2027-05-10',
  holidays: ['2027-04-26'],
  onRecord: [{ date: '2027-04-28', kind: 'hours', leave: null, hoursHundredths: 750 }],
  current: null,
} as ToRecord;

const typed: Fields = {
  paidOn: '2027-05-05',
  kind0: 'time-worked',
  amount0: '$1,234.5',
  'worked 2027-04-28': '7.5',
  'leave 2027-04-29': 'sick',
  'paid-leave 2027-04-29': '8',
  'holiday 2027-04-26': 'owed',
  'worked 2027-04-26': '8',
  anniversaryFell: 'no',
};

const asked = (fields: Fields, rows = 1) => recordingOf('r', view, { ...typed, ...fields }, rows, (date) => date);

test('what is typed becomes the record that is sent', () => {
  assert.deepEqual(asked({}), {
    id: 'r',
    employment: 'e',
    replaces: null,
    paidOn: '2027-05-05',
    lines: [{ kind: 'time-worked', amount: '1234.50', contractual: true, regular: true }],
    days: [
      { date: '2027-04-26', day: 'worked', hoursHundredths: 800 },
      { date: '2027-04-28', day: 'worked', hoursHundredths: 750 },
      { date: '2027-04-29', day: 'paid-leave', hoursHundredths: 800 },
    ],
    leave: [{ date: '2027-04-29', kind: 'sick' }],
    publicHolidays: [{ date: '2027-04-26', worked: true, alternativeOwed: true }],
    anniversaryDay: null,
  });
  const fell = asked({ anniversaryFell: 'yes', anniversaryDate: '2027-04-28', anniversaryAnswer: 'worked' });
  assert.ok(typeof fell === 'object');
  assert.deepEqual(fell.anniversaryDay, { date: '2027-04-28', worked: true, alternativeOwed: false });
});

test('what is missing or unreadable is said before anything is sent', () => {
  const said: readonly (readonly [Fields, RegExp])[] = [
    [{ paidOn: '' }, /day it was paid/],
    [{ kind0: '' }, /what each amount is for/],
    [{ amount0: '1,2.345' }, /in dollars/],
    [{ amount0: '12,50' }, /in dollars/],
    [{ amount0: '-5' }, /in dollars/],
    [{ amount0: '0' }, /for work or leave/],
    [{ 'worked 2027-04-28': '0' }, /2027-04-28: type hours/],
    [{ 'worked 2027-04-28': '24.01' }, /2027-04-28: type hours/],
    [{ kind0: 'reimbursement' }, /for work or leave/],
    [{ 'paid-leave 2027-04-28': '17' }, /2027-04-28: hours worked and on paid leave come to more than 24/],
    [{ 'worked 2027-04-28': '7:30' }, /2027-04-28: type hours/],
    [{ 'worked 2027-04-26': '', 'worked 2027-04-28': '', 'paid-leave 2027-04-29': '' }, /hours worked or on paid leave/],
    [{ 'worked 2027-04-28': '' }, /2027-04-28 has hours on record/],
    [{ 'holiday 2027-04-26': '' }, /public holiday, 2027-04-26/],
    [{ anniversaryFell: '' }, /regional anniversary day was in this period/],
    [{ anniversaryFell: 'yes' }, /date of the anniversary day/],
    [{ anniversaryFell: 'yes', anniversaryDate: '2027-05-09' }, /has to be from/],
    [{ anniversaryFell: 'yes', anniversaryDate: '2027-04-28' }, /anniversary day, 2027-04-28/],
    [{ anniversaryFell: 'yes', anniversaryDate: '2027-04-26', anniversaryAnswer: 'off' }, /already asked about/],
    [{ kind0: 'other-pay', agreed0: 'yes' }, /both questions/],
    [{ 'worked 2027-04-26': '' }, /2027-04-26: they worked that public holiday/],
    [{ 'holiday 2027-04-26': 'off' }, /2027-04-26 has hours worked/],
    [{ anniversaryFell: 'yes', anniversaryDate: '2027-04-28', anniversaryAnswer: 'off' }, /2027-04-28 has hours worked/],
  ];
  for (const [fields, message] of said) assert.match(String(asked(fields)), message);
  assert.equal(typeof asked({ amount1: '', kind1: '' }, 2), 'object', 'an empty row is left out');
});

test('a record already there fills the form and is named as the one replaced', () => {
  const sent = asked({});
  assert.ok(typeof sent === 'object');
  const { lines, ...rest } = sent;
  const current = { id: 'old', record: { ...rest, lines: lines.map((line) => ({ ...line, amount: { minor: '123450', currency: 'NZD' } })) } } as never;
  const filled = filledFrom({ ...view, current });
  assert.deepEqual(recordingOf('r', { ...view, current }, filled, 1, (date) => date), { ...sent, replaces: 'old' });
  assert.deepEqual(takingBack('r', { ...view, current }), { id: 'r', employment: 'e', replaces: 'old', takeBack: true });
  const gone = { ...view, current: { id: 'gone', record: null } };
  assert.equal(takingBack('r', gone), undefined);
  assert.deepEqual(filledFrom(gone), { 'worked 2027-04-28': '7.5' });
  assert.deepEqual(recordingOf('r', gone, typed, 1, (date) => date), { ...sent, replaces: 'gone' });
  assert.deepEqual(datesOf('2027-02-27', '2027-03-01'), ['2027-02-27', '2027-02-28', '2027-03-01']);
});

test('the days already entered fill a new record, and what is typed is totalled before it is saved', () => {
  const taken = { ...view, onRecord: [...view.onRecord, { date: '2027-04-29', kind: 'leave', leave: 'sick', hoursHundredths: 800 }] } as ToRecord;
  assert.deepEqual(filledFrom(taken), { 'worked 2027-04-28': '7.5', 'paid-leave 2027-04-29': '8', 'leave 2027-04-29': 'sick' });
  const fields = { ...typed, kind1: 'reimbursement', amount1: '20', amount2: 'x' };
  assert.deepEqual(summaryOf(view, fields, 3), { paid: { minor: '123450' }, apart: { minor: '2000' }, days: 3, unread: true });
  assert.equal(summaryOf(view, { ...typed, amount0: '$1,234.50' }, 1).unread, false);
  assert.equal(summaryOf(view, { ...typed, amount0: '12,50' }, 1).paid.minor, '0');
  assert.deepEqual(summaryOf(view, { ...typed, kind0: '' }, 1), { paid: { minor: '0' }, apart: { minor: '0' }, days: 3, unread: true });
});

test('the two questions are asked of other pay only, and wages always count', () => {
  const flags = (fields: Fields) => {
    const sent = asked(fields);
    assert.ok(typeof sent === 'object');
    return [sent.lines[0]!.contractual, sent.lines[0]!.regular];
  };
  assert.deepEqual(flags({ unusual0: 'on' }), [true, false]);
  assert.deepEqual(flags({ kind0: 'other-pay', agreed0: 'no', usual0: 'yes' }), [false, true]);
});

test('what was answered about a line is filled in again and sent the same', () => {
  const sent = asked({ unusual0: 'on', kind1: 'other-pay', amount1: '50', agreed1: 'no', usual1: 'yes' }, 2);
  assert.ok(typeof sent === 'object');
  const lines = sent.lines.map((line) => ({ ...line, amount: { minor: line.amount.replace('.', ''), currency: 'NZD' } }));
  const current = { id: 'old', record: { ...sent, lines } } as never;
  assert.deepEqual(recordingOf('r', { ...view, current }, filledFrom({ ...view, current }), 2, (date) => date), { ...sent, replaces: 'old' });
});

test('the form starts over only when what is on record or entered has changed', () => {
  const record = { paidOn: '2027-05-01', lines: [], days: [], leave: [], publicHolidays: [], anniversaryDay: null };
  const on = (id: string, paidOn: string) => startOf({ ...view, current: { id, record: { ...record, paidOn } } }).key;
  assert.equal(on('a', '2027-05-01'), on('a', '2027-05-01'));
  assert.notEqual(on('a', '2027-05-01'), on('b', '2027-05-01'));
  assert.notEqual(on('a', '2027-05-01'), on('a', '2027-05-02'));
  assert.notEqual(startOf({ ...view, onRecord: [] }).key, startOf(view).key);
});

test('a holiday answered as not worked with no paid leave on its date is pointed out', () => {
  const off: Fields = { 'holiday 2027-04-26': 'off', anniversaryFell: 'yes', anniversaryDate: '2027-04-29', anniversaryAnswer: 'off' };
  assert.deepEqual(offWithoutLeave(view, off), { holidays: ['2027-04-26'], anniversary: '2027-04-29' });
  const paid = { ...off, 'paid-leave 2027-04-26': '8', 'paid-leave 2027-04-29': '8' };
  assert.deepEqual(offWithoutLeave(view, paid), { holidays: [], anniversary: undefined });
  assert.deepEqual(offWithoutLeave(view, { 'holiday 2027-04-26': 'owed' }), { holidays: [], anniversary: undefined });
  assert.equal(offWithoutLeave(view, { ...off, anniversaryDate: '2027-05-02' }).anniversary, '2027-05-02');
  assert.equal(offWithoutLeave({ ...view, holidays: [] }, off).anniversary, '2027-04-29');
  assert.equal(offWithoutLeave({ ...view, holidays: [] }, { ...off, anniversaryDate: view.from }).anniversary, view.from);
  assert.equal(offWithoutLeave(view, { ...off, 'paid-leave 2027-04-26': ' ' }).holidays.length, 1);
  assert.equal(offWithoutLeave(view, { ...off, anniversaryDate: '2027-05-09' }).anniversary, undefined);
  assert.equal(offWithoutLeave(view, { ...off, anniversaryDate: '2027-04-26' }).anniversary, undefined);
  assert.equal(offWithoutLeave(view, { ...off, anniversaryFell: 'no' }).anniversary, undefined);
});
