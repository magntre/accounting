import assert from 'node:assert/strict';
import test from 'node:test';
import { bookingDay, lateWords, onFirstOpenDay } from './first-open-day.ts';

const locked = { lockedThrough: '2026-03-31' };
const code = (date: string, late: Parameters<typeof bookingDay>[1]) => {
  const found = bookingDay(date, late);
  return 'refused' in found ? found.refused[0].code : found;
};

test('an open day is booked on itself, and no other day is taken for it', () => {
  assert.deepEqual(code('2026-03-28', {}), { date: '2026-03-28', trueDate: null });
  assert.deepEqual(code('2026-04-01', locked), { date: '2026-04-01', trueDate: null });
  assert.equal(code('2026-04-01', { ...locked, bookOn: '2026-04-02' }), 'book_on');
  assert.equal(code('2026-03-28', { bookOn: '2026-04-01' }), 'book_on');
});

test('a locked day is booked on the first open day only when exactly that day is named', () => {
  assert.equal(code('2026-03-31', locked), 'period_locked');
  const unnamed = bookingDay('2026-03-31', locked);
  assert.equal('refused' in unnamed && unnamed.refused[0].value, '2026-04-01');
  assert.equal(code('2026-03-28', { ...locked, bookOn: '2026-04-02' }), 'book_on');
  assert.equal(code('2026-03-28', { ...locked, bookOn: '2026-03-28' }), 'book_on');
  assert.deepEqual(code('2026-03-28', { ...locked, bookOn: '2026-04-01' }), { date: '2026-04-01', trueDate: '2026-03-28' });
});

test('the words name the year only when income or expense lands in another financial year', () => {
  const march = [{ startsOn: '2000-01-01', balanceMonth: 3 }];
  const booking = { date: '2026-04-01', trueDate: '2026-03-28' };
  assert.equal(lateWords({ date: '2026-03-28', trueDate: null }, true, march).length, 0);
  assert.equal(lateWords(booking, false, march).length, 1);
  assert.equal(lateWords(booking, true, []).length, 1);
  assert.equal(lateWords(booking, true, march)[1], 'it counts in the year to 2027-03-31, not in the year to 2026-03-31');
  assert.equal(lateWords({ date: '2026-06-01', trueDate: '2026-05-30' }, true, march).length, 1);
});

test('a dry run answers for the first open day only when a locked date came with no day named', async () => {
  const lockedThrough = '2026-03-31';
  const run = (bookOn?: string) => onFirstOpenDay({ lockedThrough, bookOn }, async (late) => bookingDay('2026-03-15', late));
  assert.deepEqual(await run(), { date: '2026-04-01', trueDate: '2026-03-15' });
  const other = await run('2026-04-02');
  assert.equal('refused' in other && other.refused[0].code, 'book_on');
  let asked = 0;
  await onFirstOpenDay({ lockedThrough, bookOn: '2026-04-01' }, async () => {
    asked += 1;
    return { refused: [{ code: 'period_locked', message: 'locked', value: '2026-05-01' }] };
  });
  assert.equal(asked, 1);
  assert.deepEqual(await onFirstOpenDay({}, async (late) => bookingDay('2026-03-15', late)), { date: '2026-03-15', trueDate: null });
});
