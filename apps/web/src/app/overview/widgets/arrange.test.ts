import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arranged, moved, placed, toSave } from './arrange.ts';
import { widgets } from './registry.ts';

const usual = arranged(null, widgets);
const ids = (list: readonly { id: string }[]) => list.map(({ id }) => id);
const places = (list: Parameters<typeof placed>[0]) => placed(list).map(({ id, row, across }) => `${id} ${row} ${across}`);

test('the usual page has what waits beside the bank, and profit across below', () => {
  assert.deepEqual(places(usual), ['what-waits 1 1', 'in-the-bank 1 2', 'profit 2 1 / -1']);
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
  assert.deepEqual(ids(list), ['in-the-bank', 'what-waits', 'profit']);
  assert.deepEqual(places(list), ['in-the-bank 1 1', 'profit 2 1 / -1']);
});

test('parts in one column stand under each other', () => {
  const list = usual.map((widget) => ({ ...widget, column: 2 as const }));
  assert.deepEqual(places(list), ['what-waits 1 2', 'in-the-bank 2 2', 'profit 3 1 / -1']);
});

test('a part moves one place, and not past an end', () => {
  assert.deepEqual(ids(moved(usual, 'profit', -1)), ['what-waits', 'profit', 'in-the-bank']);
  assert.deepEqual(ids(moved(usual, 'what-waits', -1)), ids(usual));
  assert.deepEqual(ids(moved(usual, 'profit', 1)), ids(usual));
});

test('saving keeps what this person cannot see now', () => {
  const saved = [{ id: 'profit', column: 2 as const, hidden: true }];
  const list = arranged(saved, widgets.filter(({ id }) => id !== 'profit'));
  assert.deepEqual(toSave(list, saved), [
    { id: 'what-waits', column: 1, hidden: false },
    { id: 'in-the-bank', column: 2, hidden: false },
    { id: 'profit', column: 2, hidden: true },
  ]);
});
