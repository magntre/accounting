import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { keep, shortest, testDatabase, type Reached } from '../made-up-books/books.ts';
import { madeUp } from '../made-up-books/steps.ts';

let books: Awaited<ReturnType<typeof testDatabase>>;
const reached: Reached = new Map();

before(async () => {
  books = await testDatabase();
});

after(() => books.drop());

for (const seed of [7, 13, 158, 185, 198, 203, 227, 325, 366, 467]) {
  test(`books made up from seed ${seed} agree with themselves after every step`, async () => {
    const steps = madeUp(seed, 30);
    await keep(books.server, steps, reached).catch(async () => {
      const found = await shortest(books.server, steps);
      assert.fail(`seed ${seed}: ${found?.error.message}\n${JSON.stringify(found?.steps)}`);
    });
  });
}

test('a refused payment can be dealt with once a credit note leaves the invoice owing less than it', async () => {
  await keep(books.server, [
    { kind: 'invoice', contact: 0, day: 0, nets: ['10000'] },
    { kind: 'pay', of: 0, payments: [{ day: 0, amount: { size: 'all', hundredths: 1 } }], refused: true },
    { kind: 'again', of: 0, dealt: true },
    { kind: 'credit', of: 0, day: 0, line: 0, amount: { size: 'part', hundredths: 50 } },
    { kind: 'again', of: 0 },
    { kind: 'again', of: 0, dealt: true },
  ], reached);
});

test('money the books refused leaves the invoice or the bill open to be paid again', async () => {
  const all = { size: 'all', hundredths: 1 } as const;
  const done: Reached = new Map();
  await keep(books.server, [
    { kind: 'invoice', contact: 0, day: 0, nets: ['10000'] },
    { kind: 'pay', of: 0, payments: [{ day: 0, amount: all }] },
    { kind: 'credit', of: 0, day: 0, line: 0, amount: { size: 'part', hundredths: 50 } },
    { kind: 'refund', of: 1, day: 0, amount: all, refused: true },
    { kind: 'refund', of: 1, day: 0, amount: all },
    { kind: 'bill', contact: 0, day: 0, amounts: ['10000'] },
    { kind: 'own', of: 0, day: 0, amount: all, refused: true },
    { kind: 'own', of: 0, day: 0, amount: all },
    { kind: 'takeback', of: 0 },
    { kind: 'takeback', of: 0 },
    { kind: 'again', of: 0, dealt: true },
    { kind: 'again', of: 0, dealt: true },
  ], done);
  assert.deepEqual(
    ['refund saved', 'refund refused', 'refund taken back', 'refund dealt with', 'own saved', 'own refused', 'own taken back', 'own dealt with'].map((what) => done.get(what)),
    [2, 1, 1, 1, 2, 1, 1, 1],
  );
});

test('the seeds above reach payouts, bills in NZD and abroad, a close, entries on the first open day and refused entries settled or left out, GST periods filed, bills paid with own money and refunds', () => {
  const wanted = [
    'paid out', 'unsettled', 'bill saved', 'bill entry_refused', 'closed', 'first open day', 'held late', 'late payment', 'close waits', 'foreign bill paid',
    'payment booked again', 'credit note booked again', 'journal booked again', 'payment dealt with', 'settled twice', 'owes_less', 'still_owed',
    'left out', 'leave recorded', 'paid when left out', 'booked after all', 'booked after all, payment held',
    'filing waits', 'filed', 'filed past settled refusals',
    'own saved', 'own refused', 'own taken back', 'own entry_refused', 'own not-built', 'own outstanding',
    'refund saved', 'refund refused', 'refund taken back', 'refund outstanding',
  ];
  assert.ok(wanted.every((what) => reached.has(what)), JSON.stringify([...reached]));
});
