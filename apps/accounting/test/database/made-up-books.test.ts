import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { newZealand } from '../../src/countries/nz/index.ts';
import { keep, shortest, testDatabase, type Reached } from '../made-up-books/books.ts';
import { madeUp } from '../made-up-books/steps.ts';

let books: Awaited<ReturnType<typeof testDatabase>>;
const reached: Reached = new Map();

before(async () => {
  books = await testDatabase();
});

after(() => books.drop());

for (const seed of [12, 23, 39, 91, 119, 153, 185, 198, 206, 236, 274, 458]) {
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
  done.forEach((count, what) => reached.set(what, count));
});

test('money a supplier owes on a credited bill is set off against another, refused, saved and taken back', async () => {
  const all = { size: 'all', hundredths: 1 } as const;
  const done: Reached = new Map();
  await keep(books.server, [
    { kind: 'bill', contact: 0, day: 0, amounts: ['10000', '5000'] },
    { kind: 'settle', of: 0, day: 0, amount: all },
    { kind: 'billcredit', of: 0, day: 0, line: 0, amount: all, refused: true },
    { kind: 'billcredit', of: 0, day: 0, line: 0, amount: all },
    { kind: 'bill', contact: 0, day: 0, amounts: ['20000'] },
    { kind: 'setoff', of: 1, to: 1, day: 0, amount: { size: 'over', hundredths: 1 } },
    { kind: 'setoff', of: 1, to: 1, day: 0, amount: all, refused: true },
    { kind: 'setoff', of: 1, to: 1, day: 0, amount: all },
    { kind: 'takeback', of: 0 },
    { kind: 'again', of: 0, dealt: true },
    { kind: 'settle', of: 1, day: 0, amount: all },
    { kind: 'setoff', of: 1, to: 1, day: 0, amount: all },
  ], done);
  assert.deepEqual(
    ['bill credited', 'set off outstanding', 'set off saved', 'set off refused', 'set off taken back', 'set off dealt with', 'set off paid_already'].map((what) => done.get(what)),
    [1, 1, 2, 1, 1, 1, 1],
  );
  done.forEach((count, what) => reached.set(what, count));
});

test('a credit of money still owed abroad is valued when the books book it, also when booked again after a payment', async () => {
  const part = { size: 'part', hundredths: 33 } as const;
  const done: Reached = new Map();
  await keep(books.server, [
    { kind: 'invoice', contact: 0, day: 0, nets: ['20000', '97'], currency: 'USD' },
    { kind: 'credit', of: 0, day: 0, line: 0, amount: part, refused: true },
    { kind: 'pay', of: 0, payments: [{ day: 40, amount: part }] },
    { kind: 'again', of: 0 },
    { kind: 'pay', of: 0, payments: [{ day: 80, amount: part }] },
    { kind: 'credit', of: 0, day: 90, line: 1, amount: { size: 'all', hundredths: 1 } },
    { kind: 'pay', of: 0, payments: [{ day: 120, amount: { size: 'all', hundredths: 1 } }] },
    { kind: 'invoice', contact: 0, day: 0, nets: ['20000', '97'], currency: 'EUR' },
    { kind: 'pay', of: 1, payments: [{ day: 40, amount: part }] },
    { kind: 'credit', of: 1, day: 90, line: 0, amount: { size: 'all', hundredths: 1 } },
    { kind: 'invoice', contact: 0, day: 0, nets: ['500'], currency: 'USD' },
    { kind: 'credit', of: 2, day: 90, line: 0, amount: { size: 'all', hundredths: 1 }, refused: true },
    { kind: 'again', of: 0 },
    { kind: 'again', of: 0, twice: true },
  ], done);
  assert.deepEqual(['foreign credit', 'foreign credit booked again', 'foreign paid after a credit', 'settled twice'].map((what) => done.get(what)), [4, 2, 2, 1]);
  done.forEach((count, what) => reached.set(what, count));
});

for (const seed of [3000, 3001, 3005]) {
  test(`books made up from seed ${seed} agree with themselves on the invoice basis`, async (t) => {
    t.mock.method(newZealand.tax, 'checkSettings', () => undefined);
    const steps = madeUp(seed, 30);
    const done: Reached = new Map();
    await keep(books.server, steps, done, 'invoice').catch(async () => {
      const found = await shortest(books.server, steps, 'invoice');
      assert.fail(`seed ${seed}: ${found?.error.message}\n${JSON.stringify(found?.steps)}`);
    });
    assert.ok([...done.keys()].some((what) => what.endsWith(' paid before its date')), JSON.stringify([...done]));
  });
}

test('on the invoice basis GST counts on the earlier of the date and a payment until a return has taken it', async (t) => {
  t.mock.method(newZealand.tax, 'checkSettings', () => undefined);
  const all = { size: 'all', hundredths: 1 } as const;
  const done: Reached = new Map();
  await keep(books.server, [
    { kind: 'bill', contact: 0, day: 60, amounts: ['11500'] },
    { kind: 'settle', of: 0, day: 3, amount: { size: 'part', hundredths: 50 } },
    { kind: 'own', of: 0, day: 1, amount: { size: 'part', hundredths: 20 } },
    { kind: 'takeback', of: 0 },
    { kind: 'invoice', contact: 0, day: 70, nets: ['10000'] },
    { kind: 'credit', of: 0, day: 1, line: 0, amount: { size: 'part', hundredths: 50 } },
    { kind: 'file' },
    { kind: 'file' },
    { kind: 'file' },
    { kind: 'pay', of: 0, payments: [{ day: 2, amount: { size: 'part', hundredths: 40 } }], old: true },
    { kind: 'credit', of: 0, day: 1, line: 0, amount: all },
  ], done, 'invoice');
  assert.ok(done.has('bill paid before its date') && done.has('filed'), JSON.stringify([...done]));
});

test('a part paid bill may hold one cent more GST after an earlier payment is undone, as in seed 60', async () => {
  const part = (hundredths: number) => ({ size: 'part', hundredths }) as const;
  const done: Reached = new Map();
  await keep(books.server, [
    { kind: 'bill', contact: 0, day: 408, amounts: ['92'] },
    { kind: 'money', account: 1, day: 591, amount: '-118992' },
    { kind: 'money', account: 1, day: 231, amount: '-229880' },
    { kind: 'bill', contact: 1, day: 121, amounts: ['178046', '5'], currency: 'EUR' },
    { kind: 'money', account: 0, day: 835, amount: '-269986' },
    { kind: 'bill', contact: 1, day: 583, amounts: ['201739', '104506'] },
    { kind: 'settle', of: 237, day: 209, amount: part(61) },
    { kind: 'settle', of: 180, day: 704, amount: part(29) },
    { kind: 'undo', of: 673, again: true },
  ], done);
  assert.ok(done.has('cent left by an undo'), JSON.stringify([...done]));
});

test('a deposit is used on invoices a part at a time, refused, taken back and used again, and is not undone while it stands used', async () => {
  const all = { size: 'all', hundredths: 1 } as const;
  const part = { size: 'part', hundredths: 33 } as const;
  const done: Reached = new Map();
  await keep(books.server, [
    { kind: 'typed', contact: 0, day: 0, amount: '11612' },
    { kind: 'deposit', of: 0, day: 3, amount: '10001' },
    { kind: 'use', of: 0, to: 0, day: 30, amount: part },
    { kind: 'undo', of: 0 },
    { kind: 'use', of: 0, to: 0, day: 31, amount: { size: 'over', hundredths: 1 } },
    { kind: 'use', of: 0, to: 0, day: 31, amount: part, refused: true },
    { kind: 'use', of: 0, to: 0, day: 32, amount: part },
    { kind: 'takeback', of: 0 },
    { kind: 'again', of: 0, dealt: true },
    { kind: 'use', of: 0, to: 0, day: 60, amount: all },
    { kind: 'takeback', of: 0 },
    { kind: 'takeback', of: 0 },
    { kind: 'undo', of: 0 },
  ], done);
  assert.deepEqual(
    ['deposit taken', 'use saved', 'use outstanding', 'use refused', 'use taken back', 'deposit held by its use', 'deposit undone'].map((what) => done.get(what)),
    [1, 4, 1, 1, 3, 1, 1],
  );
  done.forEach((count, what) => reached.set(what, count));
});

test('the seeds above reach payouts, bills in NZD and abroad, a close, entries on the first open day and refused entries settled or left out, GST periods filed, bills paid with own money, refunds and set-offs', () => {
  const wanted = [
    'paid out', 'unsettled', 'bill saved', 'bill entry_refused', 'closed', 'first open day', 'held late', 'late payment', 'close waits', 'foreign bill paid',
    'payment booked again', 'credit note booked again', 'journal booked again', 'payment dealt with', 'settled twice', 'owes_less', 'still_owed',
    'left out', 'leave recorded', 'paid when left out', 'booked after all', 'booked after all, payment held',
    'filing waits', 'filed', 'filed past settled refusals',
    'own saved', 'own refused', 'own taken back', 'own entry_refused', 'own not-built', 'own outstanding',
    'refund saved', 'refund refused', 'refund taken back', 'refund outstanding',
    'bill credited', 'bill credit credit_amount', 'set off saved', 'set off not_owed', 'set off taken back',
    'set off outstanding', 'set off paid_already',
    'foreign credit', 'foreign credit booked again', 'foreign paid after a credit',
    'part payment GST signed',
  ];
  assert.ok(wanted.every((what) => reached.has(what)), JSON.stringify([...reached]));
});

test('money in and out by month agrees with the bank accounts through transfers, undone and recoded lines and a payout from abroad', async () => {
  const all = { size: 'all', hundredths: 1 } as const;
  const done: Reached = new Map();
  await keep(books.server, [
    { kind: 'invoice', contact: 0, day: 0, nets: ['10000'], currency: 'USD', paid: [{ day: 10, amount: all }] },
    { kind: 'payout', currency: 'USD', amount: all, received: '17000', fee: 3 },
    { kind: 'move', from: 0, day: 29, gap: 2, amount: '2500' },
    { kind: 'move', from: 1, day: 40, gap: 0, amount: '700', half: true },
    { kind: 'money', account: 0, day: 5, amount: '-4200' },
    { kind: 'money', account: 1, day: 35, amount: '900' },
    { kind: 'bill', contact: 0, day: 0, amounts: ['11500'] },
    { kind: 'settle', of: 0, day: 50, amount: { size: 'part', hundredths: 50 } },
    { kind: 'close', day: 39 },
    { kind: 'undo', of: 3, again: true },
    { kind: 'undo', of: 4 },
    { kind: 'undo', of: 0, again: true },
  ], done);
  assert.deepEqual(
    ['paid out', 'transfer over a month end', 'transfer on its way', 'money coded again', 'bill payment undone', 'transfer coded again'].map((what) => done.get(what)),
    [1, 1, 1, 1, 1, 1],
  );
  done.forEach((count, what) => reached.set(what, count));
});
