import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const folder = new URL('./', import.meta.url);
const specifiers = /(?:\bfrom|\bimport\s*\(?|\brequire\s*\()\s*['"`]([^'"`\n]+)['"`]/g;
const allowed = ['@grpc/grpc-js', '../../platform/src/index.ts'];
const allowedInTests = '../../platform/src/test-certificates.ts';
const inside = (from: string) => from.startsWith('node:') || (from.startsWith('./') && !from.includes('..'));

test('the library imports only itself, the platform library and the runtime', () => {
  const outside = readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .flatMap((file) =>
      [...readFileSync(new URL(file, folder), 'utf8').matchAll(specifiers)]
        .map(([, from]) => from)
        .filter((from) => !inside(from) && !allowed.includes(from))
        .filter((from) => !(file.endsWith('.test.ts') && from === allowedInTests)),
    );
  assert.deepEqual(outside, []);
});
