import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const workspace = new URL('../../../../', import.meta.url);

test('no database test drops its database by force, which fails it when a closed pool is still leaving', () => {
  const files = globSync('apps/*/test/database/*.ts', { cwd: workspace });
  assert.ok(files.length > 0);
  const forced = files.filter((file) => /DROP\s+DATABASE.*\bFORCE\b/i.test(readFileSync(new URL(file, workspace), 'utf8')));
  assert.deepEqual(forced, []);
});
