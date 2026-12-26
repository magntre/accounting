import assert from 'node:assert/strict';
import { test } from 'node:test';
import { places } from './uploads.ts';

test('a few uploads run at once, fewer for one tenant, and a finished one frees its place', () => {
  const take = places(3, 2);
  const first = take('a')!;
  assert.ok(take('a'));
  assert.equal(take('a'), undefined);
  assert.ok(take('b'));
  assert.equal(take('c'), undefined);
  first();
  assert.ok(take('c'));
});

test('the last place goes only to a tenant with no upload running', () => {
  const take = places(4, 2);
  take('a');
  take('a');
  take('b');
  assert.equal(take('b'), undefined);
  assert.ok(take('c'));
});
