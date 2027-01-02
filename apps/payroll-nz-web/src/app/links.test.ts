import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const here = import.meta.dirname;
const read = (file: string) => readFileSync(`${here}/${file}`, 'utf8');

test('every link and navigation goes to a page there is', () => {
  const pages = new Set([...read('routes.ts').matchAll(/\bpath: '([^'*]*)'/g)].map(([, path]) => `/${path}`));
  const sources = globSync('**/*.ts', { cwd: here }).filter((file) => !file.endsWith('.test.ts'));
  const linked = sources.flatMap((file) => [...read(file).matchAll(/(?:routerLink="|navigate\(\[')(\/[^"']*)/g)].map(([, to]) => `${file} ${to}`));
  assert.ok(linked.length > 20);
  assert.deepEqual(linked.filter((one) => !pages.has(one.split(' ')[1]!)), []);
});
