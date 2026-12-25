import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const folder = new URL('./', import.meta.url);
const specifiers = /(?:\bfrom|\bimport\s*\(?|\brequire\s*\()\s*['"`]([^'"`\n]+)['"`]/g;
const allowed = (from: string) => from.startsWith('node:') || from.startsWith('./') || from === 'oidc-provider';

test('the library imports only itself, its package and the runtime', () => {
  const outside = readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && file !== 'boundary.test.ts')
    .flatMap((file) => [...readFileSync(new URL(file, folder), 'utf8').matchAll(specifiers)].map(([, from]) => from!))
    .filter((from) => !allowed(from));
  assert.deepEqual(outside, []);
});
