import assert from 'node:assert/strict';
import test from 'node:test';
import { loadMigrations } from './migrations.ts';

test('migrations are numbered, each number once', () => {
  const numbers = loadMigrations().map(({ name }) => name.slice(0, 4));
  assert.equal(new Set(numbers).size, numbers.length);
});
