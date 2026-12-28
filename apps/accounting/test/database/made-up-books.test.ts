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

for (const seed of [55, 68, 109]) {
  test(`books made up from seed ${seed} agree with themselves after every step`, async () => {
    const steps = madeUp(seed, 30);
    await keep(books.server, steps, reached).catch(async () => {
      const found = await shortest(books.server, steps);
      assert.fail(`seed ${seed}: ${found?.error.message}\n${JSON.stringify(found?.steps)}`);
    });
  });
}

test('the seeds above reach payouts, bills in NZD and abroad, a close and entries on the first open day', () => {
  const wanted = ['paid out', 'unsettled', 'bill saved', 'bill entry_refused', 'closed', 'first open day', 'held late', 'late payment', 'close waits', 'foreign bill paid'];
  assert.ok(wanted.every((what) => reached.has(what)), JSON.stringify([...reached]));
});
