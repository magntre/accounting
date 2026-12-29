import assert from 'node:assert/strict';
import test from 'node:test';
import { balancesFrom, coveredBy, drawnFrom, moneyIn, moneyOut, type Held, type Movement, released, reversible, putInto, paidIn } from './carried.ts';

const held = (foreign: bigint, home: bigint): Held => ({ foreign, home });
const atOneAndAHalf = (excess: bigint) => (excess * 3n) / 2n;
const moved = (movement: Movement | 'overdrawn') => {
  assert.notEqual(movement, 'overdrawn');
  return movement as Movement;
};

test('money in adds its own value to the carried value', () => {
  assert.deepEqual(moneyIn(held(10_000n, 16_000n), 5_000n, 8_500n), {
    after: held(15_000n, 24_500n), foreign: 5_000n, home: 8_500n, remainder: 0n,
  });
});

test('money out releases the carried value at the weighted average', () => {
  assert.deepEqual(moneyOut(held(148_333n, 243_299n), 100_000n), {
    after: held(48_333n, 79_277n), foreign: -100_000n, home: -164_022n, remainder: 0n,
  });
  assert.equal(moved(moneyOut(held(10_000n, 16_000n), 3_333n)).home, -5_333n);
  assert.equal(moved(moneyOut(held(2n, 3n), 1n)).home, -1n);
});

test('emptying an account releases everything it carries', () => {
  assert.deepEqual(moneyOut(held(48_333n, 79_277n), 48_333n), {
    after: held(0n, 0n), foreign: -48_333n, home: -79_277n, remainder: 0n,
  });
});

test('a bank account never goes below zero', () => {
  assert.equal(moneyOut(held(10_000n, 16_000n), 10_001n), 'overdrawn');
  assert.equal(moneyOut(held(0n, 0n), 1n), 'overdrawn');
});

test('a clearing account that goes below zero values the excess as the caller says', () => {
  assert.deepEqual(moneyOut(held(5_000n, 8_000n), 8_000n, atOneAndAHalf), {
    after: held(-3_000n, -4_500n), foreign: -8_000n, home: -12_500n, remainder: 0n,
  });
  assert.deepEqual(moneyOut(held(-3_000n, -4_500n), 1_000n, atOneAndAHalf), {
    after: held(-4_000n, -6_000n), foreign: -1_000n, home: -1_500n, remainder: 0n,
  });
});

test('a value carried below zero is shared to the nearest minor unit', () => {
  assert.equal(moved(moneyOut(held(3n, -2n), 1n)).home, 1n);
  assert.equal(moved(moneyOut(held(100n, -5n), 50n)).home, 2n);
});

test('an amount is above zero and its value is not below it', () => {
  assert.throws(() => moneyOut(held(10_000n, 16_000n), -5_000n), RangeError);
  assert.throws(() => moneyOut(held(10_000n, 16_000n), 0n), RangeError);
  assert.throws(() => moneyIn(held(0n, 0n), 0n, 1n), RangeError);
  assert.throws(() => moneyIn(held(0n, 0n), 1n, -1n), RangeError);
});

test('money that carries a clearing account past zero leaves what is over at its own rate', () => {
  assert.deepEqual(moved(moneyIn(held(-3_000n, -4_500n), 5_000n, 8_000n)), {
    after: held(2_000n, 3_200n), foreign: 5_000n, home: 7_700n, remainder: 300n,
  });
  assert.deepEqual(moved(moneyIn(held(-3_000n, -4_500n), 1_000n, 1_600n)).after, held(-2_000n, -2_900n));
});

test('over several movements the rows add up to what is carried', () => {
  let now = held(0n, 0n);
  const sum = held(0n, 0n);
  const book = (movement: Movement | 'overdrawn') => {
    const done = moved(movement);
    now = done.after;
    sum.foreign += done.foreign;
    sum.home += done.home;
    assert.deepEqual(sum, now);
  };
  book(moneyIn(now, 1_000n, 1_700n));
  book(moneyOut(now, 1_600n, (excess) => excess * 2n));
  book(moneyIn(now, 200n, 330n));
  book(moneyIn(now, 500n, 800n));
  book(moneyOut(now, 30n));
  book(moneyOut(now, 70n));
  assert.deepEqual(now, held(0n, 0n));
});

test('what is left of the carried value when a balance comes back to zero is given as the remainder', () => {
  assert.deepEqual(moneyIn(held(-3_000n, -4_500n), 3_000n, 4_800n), {
    after: held(0n, 0n), foreign: 3_000n, home: 4_500n, remainder: 300n,
  });
  assert.equal(moneyIn(held(-3_000n, -4_500n), 3_000n, 4_200n).remainder, -300n);
  assert.deepEqual(moneyIn(held(-3_000n, -4_500n), 1_000n, 1_600n).after, held(-2_000n, -2_900n));
});

test('the balances from a date are the one it ends with and each later day', () => {
  const day = (day: string, foreign: bigint, home: bigint) => ({ day, foreign, home });
  const days = [day('2026-04-01', 800n, 1_200n), day('2026-04-02', -500n, -750n), day('2026-04-05', 600n, 900n)];
  assert.deepEqual(balancesFrom(days, '2026-03-31'), [held(0n, 0n), held(800n, 1_200n), held(300n, 450n), held(900n, 1_350n)]);
  assert.deepEqual(balancesFrom(days, '2026-04-02'), [held(300n, 450n), held(900n, 1_350n)]);
  assert.deepEqual(balancesFrom([], '2026-04-02'), [held(0n, 0n)]);
});

test('a bank account gives up the average up to the date of the line, never more than it holds, nor all its value while money stays', () => {
  assert.equal(released([held(800n, 1_200n)], 500n), 750n);
  assert.equal(released([held(800n, 1_200n)], 801n), 'overdrawn');
  assert.equal(released([held(400n, 600n), held(800n, 1_200n)], 500n), 'overdrawn');
  assert.equal(released([held(800n, 1_200n), held(300n, 450n), held(900n, 1_400n)], 500n), 'overdrawn');
  assert.equal(released([held(800n, 1_200n), held(500n, 900n)], 500n), 900n);
  assert.equal(released([held(800n, 2_400n), held(600n, 500n)], 400n), 333n);
  assert.equal(released([held(800n, 2_400n), held(600n, 500n)], 100n), 300n);
});

test('money is taken back only when what stays on every day is money with a value, or nothing at all', () => {
  const stays = (balance: Held, undone: Held) => reversible([balance], undone);
  assert.equal(stays(held(800n, 1_200n), held(800n, 1_200n)), true);
  assert.equal(stays(held(900n, 1_100n), held(800n, 1_200n)), false);
  assert.equal(stays(held(900n, 1_200n), held(800n, 1_200n)), false);
  assert.equal(stays(held(900n, 1_300n), held(800n, 1_200n)), true);
  assert.equal(stays(held(300n, 450n), held(800n, 1_200n)), false);
  assert.equal(stays(held(100n, 75n), held(100n, 150n)), false);
  assert.equal(stays(held(800n, 1_200n), held(800n, 1_100n)), false);
  assert.equal(stays(held(1_000n, 1_200n), held(800n, 1_100n)), true);
  const spentBetween = [held(1_000n, 1_500n), held(200n, 300n), held(1_200n, 1_800n)];
  assert.equal(reversible(spentBetween, held(500n, 750n)), false);
});

test('a payout is covered by what was held on its date and on every day since', () => {
  const valued = (balances: Held[], amount: bigint) => {
    const { value, short } = coveredBy(balances, amount);
    return [value, short];
  };
  assert.deepEqual(valued([held(1_000n, 1_600n)], 400n), [640n, 0n]);
  assert.deepEqual(valued([held(1_000n, 1_600n)], 1_400n), [1_600n, 400n]);
  assert.deepEqual(valued([held(0n, 0n)], 1_000n), [0n, 1_000n]);
  assert.deepEqual(valued([held(-500n, -800n)], 1_000n), [0n, 1_000n]);
  assert.deepEqual(valued([held(1_000n, 1_600n), held(200n, 320n)], 500n), [320n, 300n]);
  assert.deepEqual(valued([held(200n, 300n), held(1_200n, 1_900n)], 500n), [300n, 300n]);
  assert.deepEqual(valued([held(0n, 0n), held(115n, 287n)], 115n), [287n, 0n]);
  assert.deepEqual(valued([held(0n, 0n), held(115n, 287n)], 200n), [287n, 85n]);
});

test('a payout that leaves money behind never takes all its value', () => {
  const late = coveredBy([held(0n, 0n), held(115n, 287n)], 100n);
  assert.deepEqual(late.now, held(115n, 287n));
  assert.deepEqual(drawnFrom(late, 100n, 200n), { value: 200n, below: false });
  assert.deepEqual(drawnFrom(late, 100n, 287n), { value: 250n, below: false });
  assert.deepEqual(drawnFrom(late, 100n, 300n), { value: 250n, below: false });
  assert.deepEqual(drawnFrom(coveredBy([held(115n, 287n)], 200n), 200n, 220n), { value: 507n, below: true });
});

test('a value left on a zero balance is given as the remainder when money comes in again', () => {
  assert.deepEqual(moneyIn(held(0n, -1_000n), 100n, 200n), {
    after: held(100n, 200n),
    foreign: 100n,
    home: 1_200n,
    remainder: -1_000n,
  });
});

test('money put into an account takes the value it left with, and one valued below nothing is not guessed', () => {
  const short = [{ foreign: -200n, home: -360n }];
  assert.equal(putInto(short, 400n, 640n), 680n);
  assert.equal(putInto(short, 400n, 0n), 360n);
  assert.equal(putInto(short, 400n, -1n), 'unvalued');
});

const owes = held(-100_000n, -165_000n);

test('a card that owes carries each purchase at its day’s rate, and each repayment releases the average', () => {
  const bought = moved(moneyOut(owes, 20_000n, () => 33_898n));
  assert.deepEqual(bought.after, held(-120_000n, -198_898n));
  const first = paidIn([bought.after], 50_000n, 86_207n);
  assert.deepEqual(first, { after: held(-70_000n, -116_024n), foreign: 50_000n, home: 82_874n, remainder: 3_333n });
  assert.deepEqual(paidIn([first.after], 70_000n, 125_000n), { after: held(0n, 0n), foreign: 70_000n, home: 116_024n, remainder: 8_976n });
});

test('money that takes a card past zero settles the debt and holds what is over at its own cost', () => {
  const over = paidIn([held(-70_000n, -116_024n)], 100_000n, 178_571n);
  assert.deepEqual(over, { after: held(30_000n, 53_571n), foreign: 100_000n, home: 169_595n, remainder: 8_976n });
  const spent = coveredBy([over.after], 50_000n);
  assert.deepEqual([spent.value, spent.short], [53_571n, 20_000n]);
  assert.deepEqual(drawnFrom(spent, 50_000n, 34_483n), { value: 88_054n, below: true });
});

test('a repayment found late releases the average up to its date, or the one owed now where that takes too much', () => {
  assert.equal(paidIn([held(-1_000n, -1_500n), held(-2_000n, -3_600n)], 500n, 900n).home, 750n);
  assert.equal(paidIn([held(-1_000n, -4_000n), held(-600n, -1_200n)], 500n, 900n).home, 1_000n);
  assert.equal(paidIn([held(0n, 0n), held(-600n, -1_200n)], 500n, 900n).home, 1_000n);
  assert.equal(paidIn([held(-100n, -150n), held(-600n, -1_200n)], 500n, 800n).home, 1_000n);
  assert.equal(paidIn([held(300n, 450n), held(-600n, -1_200n)], 500n, 900n).home, 1_000n);
  assert.equal(paidIn([held(-500n, -900n), held(-600n, -1_200n)], 500n, 900n).home, 900n);
  assert.equal(paidIn([held(-1_000n, -2_000n), held(-1_000n, -1_000n)], 500n, 900n).home, 500n);
  assert.equal(paidIn([held(-1_000n, -1_500n), held(-600n, -1_200n)], 600n, 900n).home, 1_200n);
  assert.equal(paidIn([held(-600n, 100n), held(-600n, -1_200n)], 500n, 900n).home, 1_000n);
  assert.deepEqual(paidIn([held(-100n, -180n), held(50n, 90n)], 100n, 170n), { after: held(150n, 260n), foreign: 100n, home: 170n, remainder: 0n });
  assert.deepEqual(paidIn([held(500n, 900n)], 100n, 190n).after, held(600n, 1_090n));
});

test('a repayment is above zero and its value is not below it', () => {
  assert.throws(() => paidIn([owes], 0n, 1n), RangeError);
  assert.throws(() => paidIn([owes], 1n, -1n), RangeError);
});
