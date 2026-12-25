import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { menu, sectionAt, visibleMenu } from './menu.ts';

test('every page sits under its section, once, with a permission', () => {
  const paths = menu.flatMap((section) => section.pages.map((page) => page.path));
  assert.equal(new Set(paths).size, paths.length);
  for (const section of menu) {
    assert.ok(section.pages.length > 0, section.id);
    for (const page of section.pages) {
      assert.ok(page.path.startsWith(`${section.id}/`), page.path);
      assert.ok(page.permission.startsWith(`${section.id}.`), page.path);
    }
  }
});

test('a page without permission is not listed, and an emptied section goes with it', () => {
  const visible = visibleMenu((permission) => permission === 'settings.read');
  assert.deepEqual(visible.map((section) => section.id), ['settings']);
  assert.deepEqual(visible[0]?.pages.map((page) => page.path), ['settings/chart', 'settings/opening', 'settings/business']);
});

test('the section of an address is its first segment', () => {
  assert.equal(sectionAt('/bank/lines?line=3')?.id, 'bank');
  assert.equal(sectionAt('/banking'), undefined);
  assert.equal(sectionAt('/'), undefined);
});

test('every section has its own colour and pale tint, light and dark', () => {
  const tokens = readFileSync(new URL('../../../../libs/web/src/styles/tokens.css', import.meta.url), 'utf8');
  assert.equal(new Set(menu.map((section) => section.id)).size, menu.length);
  for (const { id } of menu) {
    for (const name of [id, `${id}-pale`]) {
      assert.equal(tokens.match(new RegExp(`--${name}: #[0-9a-f]{6};`, 'g'))?.length, 2, name);
    }
    assert.match(tokens, new RegExp(`\\[data-section='${id}'\\] \\{\\s*--section: var\\(--${id}\\);\\s*--section-pale: var\\(--${id}-pale\\);`), id);
  }
});
