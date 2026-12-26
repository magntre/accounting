import assert from 'node:assert/strict';
import test from 'node:test';
import { tickable } from './consent.ts';

test('only what was asked can be ticked, each once, and preparing needs the bank lines', () => {
  const asked = ['books.reports', 'books.bank', 'books.prepare'];
  for (const ticked of [['books.reports'], ['books.bank', 'books.prepare'], asked]) {
    assert.deepEqual(tickable(ticked, asked), ticked);
  }
  for (const ticked of [undefined, 'books.reports', [], ['books.reports', 'books.reports'], ['books.send'], [1], ['books.prepare']]) {
    assert.equal(tickable(ticked, asked), undefined, String(ticked));
  }
  assert.equal(tickable(['books.bank'], ['books.reports']), undefined);
});
