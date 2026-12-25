import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const folder = new URL('../', import.meta.url);
const specifiers = /(?:\bfrom|\bimport\s*\(?|\brequire\s*\()\s*['"`]([^'"`\n]+)['"`]/g;
const beside = (path: string) => new URL(path, folder).href;
const packages = ['openid-client', 'pg'];
const shared = ['../database/src/database.ts', '../database/src/settings.ts', '../api/src/errors.ts'].map(beside);
const forTests = ['../platform/src/test-certificates.ts'].map(beside);
const allowed = (from: string, file: string) => {
  if (from.startsWith('node:') || packages.includes(from)) return true;
  if (!from.startsWith('.')) return false;
  const target = new URL(from, new URL(file, folder)).href;
  return target.startsWith(folder.href) || shared.includes(target) || (file.endsWith('.test.ts') && forTests.includes(target));
};
const sources = readdirSync(folder, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.ts') && !file.endsWith('boundary.test.ts'))
  .map((file) => ({ file, text: readFileSync(new URL(file, folder), 'utf8') }));

test('the library imports only itself, the database library, the error codes, its packages and the runtime', () => {
  const outside = sources.flatMap(({ file, text }) =>
    [...text.matchAll(specifiers)]
      .map(([, from]) => from)
      .filter((from) => !allowed(from, file))
      .map((from) => `${file}: ${from}`),
  );
  assert.deepEqual(outside, []);
});

test('the library names no app, table of an app or cookie of an app', () => {
  const known = /accounting|payroll|ird-nz|payments|\bbooks\b|__Host-(signin|session)\b/i;
  const naming = sources.filter(({ file, text }) => file.startsWith('src/') && !file.endsWith('.test.ts') && known.test(text));
  assert.deepEqual(naming.map(({ file }) => file), []);
});
