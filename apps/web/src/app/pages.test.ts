import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const components = readdirSync(import.meta.dirname, { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.component.ts'))
  .map((name) => ({ name, source: readFileSync(`${import.meta.dirname}/${name}`, 'utf8') }));

test('no screen draws its own page title beside the shared heading', () => {
  assert.deepEqual(
    components.filter(({ source }) => source.includes('<h1')).map(({ name }) => name),
    [],
  );
});

test('every checkbox label is marked as one, so it stays a row', () => {
  const labels = components.flatMap(({ name, source }) =>
    [...source.matchAll(/<label([^>]*)>\s*<input[^>]*type="checkbox"/g)].map(([, attributes]) => ({ name, attributes: attributes! })),
  );
  assert.ok(labels.length > 0);
  assert.deepEqual(
    labels.filter(({ attributes }) => !/class="(?:[^"]* )?check(?: [^"]*)?"/.test(attributes)),
    [],
  );
});
