import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cursorOf, pageOf, placeOf } from './pages.ts';

const place = (date: string, last: number) => ({ date, id: `6f1c9e2a-3b4d-4c5e-8f90-12345678900${last}` });
const coded = (text: string) => Buffer.from(text).toString('base64url');

test('a cursor gives back the place it was made of', () => {
  assert.deepEqual(placeOf(cursorOf(place('2026-04-01', 1))), place('2026-04-01', 1));
});

test('anything else is no cursor', () => {
  const { id } = place('2026-04-01', 1);
  for (const cursor of ['', 'x', coded('2026-04-01'), coded(`2026-02-30 ${id}`), coded('2026-04-01 1'), coded(`2026-04-01 ${id} x`)]) {
    assert.equal(placeOf(cursor), undefined, cursor);
  }
});

test('a page names the next one only when a line is left over', () => {
  const rows = [place('2026-04-03', 3), place('2026-04-02', 2), place('2026-04-01', 1)];
  assert.deepEqual(pageOf(rows, 3), { lines: rows, next: null });
  assert.deepEqual(pageOf(rows, 2), { lines: rows.slice(0, 2), next: cursorOf(rows[1]) });
  assert.deepEqual(pageOf([], 2), { lines: [], next: null });
});
