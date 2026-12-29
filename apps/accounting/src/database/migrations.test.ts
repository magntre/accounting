import assert from 'node:assert/strict';
import test from 'node:test';
import { loadMigrations } from './migrations.ts';
import { actions } from '../users/events.ts';

test('migrations are numbered, each number once', () => {
  const numbers = loadMigrations().map(({ name }) => name.slice(0, 4));
  assert.equal(new Set(numbers).size, numbers.length);
});

test('every event this application records is one the latest check of the events table allows', () => {
  const sql = loadMigrations().map((migration) => migration.sql).join('\n');
  const allowed = [...sql.matchAll(/events_action_check CHECK \(action IN \(([^)]*)\)/g)].at(-1)![1]!;
  assert.deepEqual(actions.filter((action) => !allowed.includes(`'${action}'`)), []);
});
