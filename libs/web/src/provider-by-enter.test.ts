import assert from 'node:assert/strict';
import { test } from 'node:test';
import { providerByEnter } from './provider-by-enter.ts';

test('Enter starts sign-in only when there is one way to sign in', () => {
  assert.equal(providerByEnter(['only']), 'only');
  assert.equal(providerByEnter(['first', 'second']), undefined);
  assert.equal(providerByEnter([]), undefined);
  assert.equal(providerByEnter(undefined), undefined);
});
