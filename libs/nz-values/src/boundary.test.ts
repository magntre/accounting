import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const source = import.meta.dirname;
const testOnly = ['node:assert/strict', 'node:fs', 'node:path', 'node:test'];
const outsideWorld = /\b(?:fetch\s*\(|console\.|process\.|performance\.|crypto\.|Date\.now\b|Date\(\s*\)|Math\.random\b|set(?:Timeout|Interval|Immediate)\b)/;

test('the shared values import only each other and read nothing outside', () => {
  const files = globSync('*.ts', { cwd: source });
  assert.ok(files.length > 1);
  for (const file of files) {
    const text = readFileSync(resolve(source, file), 'utf8');
    for (const [, specifier = ''] of text.matchAll(/(?:\bfrom\s+|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"`]([^'"`]+)['"`]/g)) {
      if (file.endsWith('.test.ts') && testOnly.includes(specifier)) continue;
      assert.match(specifier, /^\.\/[^/]+$/, `${file} imports ${specifier}`);
    }
    if (!file.endsWith('.test.ts')) assert.doesNotMatch(text, outsideWorld, file);
  }
});
