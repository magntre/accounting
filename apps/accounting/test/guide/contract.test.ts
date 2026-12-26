import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pageProblems } from './contract.ts';

const root = path.resolve(import.meta.dirname, '../../../..');
const guide = path.join(root, 'docs/guide');
const entries = readdirSync(guide, { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory());
const files = entries.map((entry) => path.relative(guide, path.join(entry.parentPath, entry.name)));
const inRepository = (file: string) => statSync(path.join(root, file), { throwIfNoEntry: false })?.isFile() ?? false;
const problems = (text: string) => pageProblems(text, { page: 'page.md', folder: 'docs/guide', files: new Set(['page.md', 'other.md', 'shot.png']), inRepository });

test('a page with a title and links to pages, images, the repository and the web passes', () => {
  assert.deepEqual(problems('# Title\n\n[a](other.md#x) ![b](shot.png) [c](../operator/README.md) [d](https://example.com) [e](#f)\n'), []);
});

test('each breach of the contract is named', () => {
  for (const [text, breach] of [
    ['no title\n', /Title/],
    ['---\ntitle: x\n---\n', /Title/],
    ['# T\n\n<br>\n', /raw HTML/],
    ['# T\n\n[a](/docs/x.md)\n', /must be relative/],
    ['# T\n\n[a](http://example.com)\n', /must be relative/],
    ['# T\n\n[a](missing.md)\n', /leads nowhere/],
    ['# T\n\n[a]: missing.md\n', /leads nowhere/],
    ['# T\n\n[a](../../gone.md)\n', /leads nowhere/],
    ['# T\n\n[a](../operator)\n', /leads nowhere/],
    ['# T\n\n![a](other.md)\n', /wrong kind/],
    ['# T\n\n[a](shot.png)\n', /wrong kind/],
  ] as const) {
    const found = problems(text);
    assert.equal(found.length, 1, text);
    assert.match(found[0]!, breach, text);
  }
});

test('links and HTML inside code are not read', () => {
  assert.deepEqual(problems('# T\n\n`<name>`\n\n```\n[a](missing.md)\n<br>\n```\n'), []);
});

test('the guide keeps the page contract of the documentation site', () => {
  assert.deepEqual(entries.filter((entry) => entry.isSymbolicLink()).map((entry) => entry.name), []);
  const found = files.flatMap((file) => {
    assert.match(file, /(?:^|\/)(?:README\.md|[a-z0-9][a-z0-9-]*\.(?:md|png|jpe?g|gif|webp))$/);
    if (!file.endsWith('.md')) return [];
    const text = readFileSync(path.join(guide, file), 'utf8');
    return pageProblems(text, { page: file, folder: 'docs/guide', files: new Set(files), inRepository });
  });
  assert.deepEqual(found, []);
});

test('the first page of the guide lists every other page', () => {
  const first = readFileSync(path.join(guide, 'README.md'), 'utf8');
  for (const file of files.filter((name) => name.endsWith('.md') && name !== 'README.md')) {
    assert.ok(first.includes(`](${file})`), `${file} is not listed in README.md`);
  }
});

test('the operator pages keep the page contract and the first one lists the others', () => {
  const operator = path.join(guide, '../operator');
  const listed = readdirSync(operator, { withFileTypes: true });
  assert.deepEqual(listed.filter((entry) => entry.isSymbolicLink()).map((entry) => entry.name), []);
  const pages = listed.map((entry) => entry.name);
  for (const page of pages) assert.match(page, /^(?:README|[a-z0-9][a-z0-9-]*)\.md$/);
  const first = readFileSync(path.join(operator, 'README.md'), 'utf8');
  const found = pages.flatMap((page) => {
    if (page !== 'README.md') assert.ok(first.includes(`](${page})`), `${page} is not listed in README.md`);
    const text = readFileSync(path.join(operator, page), 'utf8');
    return pageProblems(text, { page, folder: 'docs/operator', files: new Set(pages), inRepository });
  });
  assert.deepEqual(found, []);
});
