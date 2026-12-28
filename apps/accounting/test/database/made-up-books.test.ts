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

for (const seed of [10, 11, 92, 141, 172, 378, 428]) {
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
    { kind: 'again', of: 0, dealt: true },
  ], reached);
});

test('the seeds above reach payouts, bills in NZD and abroad, a close, entries on the first open day and refused entries settled or left out, and GST periods filed', () => {
  const wanted = [
    'paid out', 'unsettled', 'bill saved', 'bill entry_refused', 'closed', 'first open day', 'held late', 'late payment', 'close waits', 'foreign bill paid',
    'payment booked again', 'credit note booked again', 'journal booked again', 'payment dealt with', 'settled twice', 'owes_less', 'still_owed',
    'left out', 'leave recorded', 'paid when left out', 'booked after all', 'booked after all, payment held',
    'filing waits', 'filed', 'filed past settled refusals',
  ];
  assert.ok(wanted.every((what) => reached.has(what)), JSON.stringify([...reached]));
});
