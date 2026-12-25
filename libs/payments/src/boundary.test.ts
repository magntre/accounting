import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { test } from 'node:test';

const source = import.meta.dirname;
const workspace = resolve(source, '../../..');
const testOnly = ['node:assert/strict', 'node:fs', 'node:path', 'node:test'];
const outsideWorld = /\b(?:fetch\s*\(|console\.|process\.|performance\.|crypto\.|Date\.now\b|Date\(\s*\)|Math\.random\b|set(?:Timeout|Interval|Immediate)\b)/;

function imports(path: string): string[] {
  const found = readFileSync(path, 'utf8').matchAll(/(?:\bfrom\s+|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"`]([^'"`]+)['"`]/g);
  return Array.from(found, ([, specifier = '']) => specifier);
}

test('the library imports only itself, so no database, network, payroll or accounting', () => {
  const files = globSync('**/*.ts', { cwd: source });
  assert.ok(files.flatMap((file) => imports(resolve(source, file))).length > 0);
  for (const file of files) {
    for (const specifier of imports(resolve(source, file))) {
      if (file.endsWith('.test.ts') && testOnly.includes(specifier)) continue;
      assert.ok(specifier.startsWith('.'), `${file} imports ${specifier}`);
      const target = relative(source, resolve(source, dirname(file), specifier));
      assert.ok(!target.startsWith('..'), `${file} imports ${specifier}`);
    }
  }
});

test('the library reads no clock, network, environment or randomness and writes no log', () => {
  for (const file of globSync('**/*.ts', { cwd: source })) {
    if (file.endsWith('.test.ts')) continue;
    assert.doesNotMatch(readFileSync(resolve(source, file), 'utf8'), outsideWorld, file);
  }
});

test('nothing outside payments imports it', () => {
  const own = ['apps', 'libs'].map((folder) => `${folder}${sep}payments${sep}`);
  const files = globSync('{apps,libs}/**/*.{ts,tsx,mts,cts,js,mjs,cjs}', { cwd: workspace }).filter(
    (file) => !own.some((prefix) => file.startsWith(prefix)) && !file.split(sep).some((part) => part === 'node_modules' || part === 'dist'),
  );
  assert.ok(files.length > 0);
  for (const file of files) {
    for (const specifier of imports(resolve(workspace, file))) {
      assert.doesNotMatch(specifier, /(?:^|\/)payments(?:\/|$)/, `${file} imports ${specifier}`);
    }
  }
});
