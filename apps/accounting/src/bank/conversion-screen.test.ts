import assert from 'node:assert/strict';
import { test } from 'node:test';
import { likeliest } from './conversion-screen.ts';

const side = (line: string, date: string, worth?: bigint) => ({ line, date, worth });
const order = (sides: ReturnType<typeof side>[], worth?: bigint) => likeliest(sides, { date: '2026-04-10', worth }).map(({ line }) => line);

test('the closest amount within five days is offered first, and a line further off comes after all of those', () => {
  const sides = [side('far-exact', '2026-04-20', 1000n), side('near-off', '2026-04-10', 1400n), side('close', '2026-04-13', 990n)];
  assert.deepEqual(order(sides, 1000n), ['close', 'near-off', 'far-exact']);
});

test('a line whose amount cannot be compared comes after those that can', () => {
  assert.deepEqual(order([side('unrated', '2026-04-10'), side('rated', '2026-04-12', 1200n)], 1000n), ['rated', 'unrated']);
});

test('with no rate to compare amounts by, the nearest date is offered first', () => {
  const sides = [side('later', '2026-04-13'), side('same-day', '2026-04-10')];
  assert.deepEqual(order(sides), ['same-day', 'later']);
});
