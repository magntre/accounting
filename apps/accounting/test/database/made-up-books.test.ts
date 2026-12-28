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

for (const seed of [1, 2, 18, 30]) {
  test(`books made up from seed ${seed} agree with themselves after every step`, async () => {
    const steps = madeUp(seed, 30);
    await keep(books.server, steps, reached).catch(async () => {
      const found = await shortest(books.server, steps);
      assert.fail(`seed ${seed}: ${found?.error.message}\n${JSON.stringify(found?.steps)}`);
    });
  });
}

test('the seeds above reach a payout, a payout that waits, a paid bill and a refused one', () => {
  const wanted = ['paid out', 'unsettled', 'bill saved', 'bill unknown_document'];
  assert.ok(wanted.every((what) => reached.has(what)), JSON.stringify([...reached]));
});
