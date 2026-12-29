import assert from 'node:assert/strict';
import { test } from 'node:test';
import { wireLine, type ListedLine } from './views.ts';

const listed: ListedLine = { id: 'a', date: '2026-02-03', amount: '-100', currency: 'NZD', description: 'a', excluded: null, held: false, coding: null, gone: false, changed: false, late: false, files: 0 };

test('a line carries gone and changed only when they are true', () => {
  const plain = wireLine(listed);
  assert.deepEqual(['gone' in plain, 'changed' in plain], [false, false]);
  const marked = wireLine({ ...listed, gone: true, changed: true });
  assert.deepEqual([marked.gone, marked.changed], [true, true]);
});
