import assert from 'node:assert/strict';
import test from 'node:test';
import { moneyIn, moneyOut, type Held, type Movement } from './carried.ts';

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
