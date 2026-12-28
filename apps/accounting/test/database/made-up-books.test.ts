import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { keep, shortest, testDatabase } from '../made-up-books/books.ts';
import { madeUp } from '../made-up-books/steps.ts';

let books: Awaited<ReturnType<typeof testDatabase>>;

before(async () => {
  books = await testDatabase();
});

after(() => books.drop());

for (const seed of [1, 2, 3, 4]) {
  test(`books made up from seed ${seed} agree with themselves after every step`, async () => {
    const steps = madeUp(seed, 30);
    await keep(books.server, steps).catch(async () => {
      const found = await shortest(books.server, steps);
      assert.fail(`seed ${seed}: ${found?.error.message}\n${JSON.stringify(found?.steps)}`);
    });
  });
}
