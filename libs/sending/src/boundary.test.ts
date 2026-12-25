import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { test } from 'node:test';

const workspace = resolve(import.meta.dirname, '../../..');
const own = /^libs\/sending\//;
const shared = /^libs\/(database|signin)\//;
const testOnly = /^libs\/platform\/src\/test-certificates\.ts$/;
const users = /^(apps\/(ird-nz|payments)|libs\/sending)\//;

function imports(): { file: string; target: string }[] {
  const files = globSync('{apps,libs}/**/*.ts', { cwd: workspace, exclude: (name) => name === 'node_modules' });
  return files.flatMap((file) => {
    const source = readFileSync(resolve(workspace, file), 'utf8');
    const found = source.matchAll(/(?:\bfrom|\bimport|\brequire)\s*\(?\s*['"`](\.[^'"`]*)['"`]/g);
    return [...found].map(([, specifier = '']) => ({
      file: file.split(sep).join('/'),
      target: relative(workspace, resolve(workspace, dirname(file), specifier)).split(sep).join('/'),
    }));
  });
}

test('only the two sending apps use this library, and it imports only the database and sign-in libraries, and in tests the test certificates', () => {
  const all = imports();
  assert.ok(all.some(({ file }) => own.test(file)));
  const crossing = all.filter(({ file, target }) =>
    own.test(file) ? !own.test(target) && !shared.test(target) && !(file.endsWith('.test.ts') && testOnly.test(target)) : own.test(target) && !users.test(file),
  );
  assert.deepEqual(crossing, []);
});
