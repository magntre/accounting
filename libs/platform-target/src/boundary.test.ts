import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const folder = new URL('./', import.meta.url);

test('the library imports only itself and the runtime', () => {
  const outside = readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .flatMap((file) =>
      [...readFileSync(new URL(file, folder), 'utf8').matchAll(/(?:\bfrom|\bimport\s*\(?|\brequire\s*\()\s*['"`]([^'"`\n]+)['"`]/g)].map(([, from]) => from),
    )
    .filter((from) => !from.startsWith('node:') && (!from.startsWith('./') || from.includes('..')));
  assert.deepEqual(outside, []);
});
