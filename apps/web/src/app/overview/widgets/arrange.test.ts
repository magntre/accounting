import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arranged, banded, moved, toSave } from './arrange.ts';
import { widgets } from './registry.ts';

const usual = arranged(null, widgets);
const ids = (list: readonly { id: string }[]) => list.map(({ id }) => id);
const places = (list: Parameters<typeof banded>[0]) => banded(list).map((band) => band.map((column) => column.map(({ id, at }) => `${at} ${id}`).join(', ')));

test('the usual page has what waits beside the bank, and profit across below', () => {
  assert.deepEqual(places(usual), [['0 what-waits', '1 in-the-bank, 2 owed-to-you, 3 owed-by-you'], ['4 profit']]);
});

test('a saved arrangement gives the order, column and what is hidden; a part it lacks comes last', () => {
  const list = arranged(
    [
      { id: 'in-the-bank', column: 1, hidden: false },
      { id: 'gone', column: 2, hidden: false },
      { id: 'what-waits', column: 1, hidden: true },
    ],
    widgets,
  );
  assert.deepEqual(ids(list), ['in-the-bank', 'what-waits', 'owed-to-you', 'owed-by-you', 'profit']);
  assert.deepEqual(places(list), [['0 in-the-bank', '1 owed-to-you, 2 owed-by-you'], ['3 profit']]);
});

test('parts in one column stand under each other', () => {
  const list = usual.map((widget) => ({ ...widget, column: 2 as const }));
  assert.deepEqual(places(list), [['', '0 what-waits, 1 in-the-bank, 2 owed-to-you, 3 owed-by-you'], ['4 profit']]);
  assert.deepEqual(places(moved(usual, 'profit', -1)), [['0 what-waits', '1 in-the-bank, 2 owed-to-you'], ['3 profit'], ['', '4 owed-by-you']]);
});

test('a part moves one place, and not past an end', () => {
  assert.deepEqual(ids(moved(usual, 'profit', -1)), ['what-waits', 'in-the-bank', 'owed-to-you', 'profit', 'owed-by-you']);
  assert.deepEqual(ids(moved(usual, 'what-waits', -1)), ids(usual));
  assert.deepEqual(ids(moved(usual, 'profit', 1)), ids(usual));
});

test('saving keeps what this person cannot see now', () => {
  const saved = [{ id: 'profit', column: 2 as const, hidden: true }];
  const list = arranged(saved, widgets.filter(({ id }) => id !== 'profit'));
  assert.deepEqual(toSave(list, saved), [
    { id: 'what-waits', column: 1, hidden: false },
    { id: 'in-the-bank', column: 2, hidden: false },
    { id: 'owed-to-you', column: 2, hidden: false },
    { id: 'owed-by-you', column: 2, hidden: false },
    { id: 'profit', column: 2, hidden: true },
  ]);
});
