import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const folder = new URL('../', import.meta.url);
const specifiers = /(?:\bfrom|\bimport\s*\(?|\brequire\s*\()\s*['"`]([^'"`\n]+)['"`]/g;
const allowed = ['openid-client', 'pg', '../../database/src/database.ts', '../../database/src/settings.ts'];
const inside = (from: string, file: string) =>
  from.startsWith('node:') || (from.startsWith('.') && new URL(from, new URL(file, folder)).href.startsWith(folder.href));
const sources = readdirSync(folder, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.ts') && !file.endsWith('boundary.test.ts'))
  .map((file) => ({ file, text: readFileSync(new URL(file, folder), 'utf8') }));

test('the library imports only itself, the database library, its packages and the runtime', () => {
  const outside = sources.flatMap(({ file, text }) =>
    [...text.matchAll(specifiers)]
      .map(([, from]) => from)
      .filter((from) => !inside(from, file) && !allowed.includes(from))
      .map((from) => `${file}: ${from}`),
  );
  assert.deepEqual(outside, []);
});

test('the library names no app, table of an app or cookie of an app', () => {
  const known = /accounting|payroll|ird-nz|payments|\bbooks\b|__Host-(signin|session)\b/i;
  const naming = sources.filter(({ file, text }) => file.startsWith('src/') && !file.endsWith('.test.ts') && known.test(text));
  assert.deepEqual(naming.map(({ file }) => file), []);
});
