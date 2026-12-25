import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { test } from 'node:test';

const workspace = resolve(import.meta.dirname, '../../..');
const payments = /^(apps|libs)\/payments\//;
const shared = /^libs\/(database|nz-values|platform|platform-target|sending|signin)\//;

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

test('payments and the rest of the workspace import nothing of each other but the shared libraries', () => {
  const all = imports();
  assert.ok(all.some(({ file }) => payments.test(file)));
  const crossing = all.filter(({ file, target }) =>
    payments.test(file) ? !payments.test(target) && !shared.test(target) : payments.test(`${target}/`),
  );
  assert.deepEqual(crossing, []);
});
