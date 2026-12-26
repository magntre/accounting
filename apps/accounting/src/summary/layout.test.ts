import assert from 'node:assert/strict';
import { test } from 'node:test';
import { layoutOf, readWidgets } from './layout.ts';

const widget = { id: 'money-owed', column: 1, hidden: false };
const numbered = (count: number) => Array.from({ length: count }, (_, at) => ({ ...widget, id: `w${at}` }));

test('a page is read as it is, in its order, with ids it does not know', () => {
  const widgets = [widget, { id: 'something-newer', column: 2, hidden: true }, { id: `a${'b'.repeat(39)}`, column: 1, hidden: false }];
  assert.deepEqual(readWidgets({ widgets }), widgets);
  assert.deepEqual(readWidgets({ widgets: [] }), []);
  assert.equal(readWidgets({ widgets: numbered(50) })!.length, 50);
});

test('anything else is refused whole', () => {
  const bad: unknown[] = [
    undefined,
    null,
    'widgets',
    [],
    {},
    { widgets: null },
    { widgets: [], page: 'other' },
    { widgets: numbered(51) },
    { widgets: [widget, widget] },
    { widgets: [null] },
    { widgets: ['money-owed'] },
  ];
  for (const change of [
    { id: 'Money' },
    { id: '1st' },
    { id: '' },
    { id: `a${'b'.repeat(40)}` },
    { id: 'owed\n' },
    { id: 7 },
    { column: 0 },
    { column: 3 },
    { column: '1' },
    { hidden: 'no' },
    { hidden: undefined },
    { size: 'full' },
  ]) {
    bad.push({ widgets: [{ ...widget, ...change }] });
  }
  for (const body of bad) assert.equal(readWidgets(body), undefined, JSON.stringify(body));
});

test('no widgets is the usual page', () => {
  assert.deepEqual(layoutOf(undefined), { widgets: null });
  assert.deepEqual(layoutOf([]), { widgets: null });
  assert.deepEqual(layoutOf([{ id: 'money-owed', column: 2, hidden: true }]), {
    widgets: [{ id: 'money-owed', column: 2, hidden: true }],
  });
});
