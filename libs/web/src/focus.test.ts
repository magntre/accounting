import assert from 'node:assert/strict';
import { test } from 'node:test';
import { headingTakesFocus } from './focus.ts';

test('a new page gives the heading focus unless the page chose its own', () => {
  assert.equal(headingTakesFocus({ pathChanged: true, lost: false, chosenByPage: false }), true);
  assert.equal(headingTakesFocus({ pathChanged: true, lost: false, chosenByPage: true }), false);
});

test('a change of query moves focus only when the focused element is gone', () => {
  assert.equal(headingTakesFocus({ pathChanged: false, lost: false, chosenByPage: false }), false);
  assert.equal(headingTakesFocus({ pathChanged: false, lost: true, chosenByPage: false }), true);
});
