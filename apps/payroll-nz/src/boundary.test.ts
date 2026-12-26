import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { test } from 'node:test';

const workspace = resolve(import.meta.dirname, '../../..');
const payrolls = /^(apps|libs)\/payroll-nz(-web)?\//;
const browsers = /^apps\/payroll-nz-web\//;
const browserShared = /^libs\/web\/src\//;
const forBrowsers = /^(apps\/payroll-nz-web|apps\/payroll-nz\/src\/views|libs\/web)\//;
const shared = /^libs\/(database|nz-values|platform|platform-target|signin)\/|^libs\/web\/src\/routes\.ts$/;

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

test('payroll and the rest of the workspace import nothing of each other but the shared libraries', () => {
  const all = imports();
  assert.ok(all.some(({ file }) => payrolls.test(file)));
  assert.ok(all.some(({ file }) => browsers.test(file)));
  const crossing = all.filter(({ file, target }) =>
    payrolls.test(file)
      ? !payrolls.test(target) && !shared.test(target) && !(browsers.test(file) && browserShared.test(target))
      : payrolls.test(`${target}/`),
  );
  assert.deepEqual(crossing, []);
  assert.deepEqual(all.filter(({ file, target }) => browsers.test(file) && !forBrowsers.test(target)), []);
});
