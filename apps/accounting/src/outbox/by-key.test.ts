import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const sources = join(import.meta.dirname, '..');
const joined = String.raw`(\|\||\b(concat|concat_ws|format)\()`;
const computed = new RegExp(
  String.raw`\bexternal_id\s*(=(?!\s*ANY\(ARRAY\(SELECT\b)|IN\b)\s*[^\n]*${joined}|\|\|[^\n]*=\s*\w+\.external_id\b`,
  'g',
);
const found = (text: string) => [...text.matchAll(computed)].map(({ index }) => text.slice(0, index).split('\n').length);

test('the check sees a key joined together, on one line or two', () => {
  for (const text of [
    "p.external_id = 'acc:bill/' || d.id",
    "p.external_id =\n  'acc:bill/' || d.id",
    'external_id IN (SELECT $1 || id FROM chain)',
    "p.external_id = concat('acc:bill/', d.id)",
    "p.external_id = format('acc:bill/%s', d.id)",
    "p.external_id = ANY(ARRAY['acc:bill/' || d.id])",
    "'acc:bill/' || d.id = p.external_id",
  ])
    assert.equal(found(text).length, 1, text);
  for (const text of ['p.external_id = by_key.key', 'external_id = $2', 'external_id = ANY(ARRAY(SELECT $1 || id FROM chain))'])
    assert.equal(found(text).length, 0, text);
});

test('no query looks a posting up by a key joined together in the condition', () => {
  const lines = readdirSync(sources, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .flatMap((file) => found(readFileSync(join(sources, file), 'utf8')).map((line) => `${file}:${line}`));
  assert.deepEqual(lines, [], 'use postingsByKey from outbox/by-key.ts: row-level security keeps the index from such a key');
});
