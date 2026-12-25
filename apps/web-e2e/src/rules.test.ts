import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const project = join(import.meta.dirname, '..');
const read = (path: string) => readFileSync(join(project, path), 'utf8');
const sources = readdirSync(join(project, 'tests'), { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts'));
const specs = sources.filter((file) => file.endsWith('.spec.ts'));

test('every spec takes test from the fixtures', () => {
  assert.notEqual(specs.length, 0);
  for (const spec of specs) {
    const source = read(join('tests', spec));
    assert.match(source, /import \{[^}]*\btest\b[^}]*\} from '\.\/fixtures\.ts'/, spec);
    assert.doesNotMatch(source, /['"](@playwright\/test|playwright|playwright-core|@axe-core\/playwright)(\/[^'"]*)?['"]/, spec);
  }
});

test('no spec loosens a check', () => {
  for (const file of sources) {
    const source = read(join('tests', file));
    assert.doesNotMatch(source, /\bdisableRules\b|\.exclude\(/, file);
    if (file !== 'fixtures.ts') assert.doesNotMatch(source, /\bwatched\b/, file);
    assert.doesNotMatch(source, /\btest(\.\w+)*\.(skip|fixme)\b|\bexpect\.(soft|configure)\b/, file);
    if (file !== 'fixtures.spec.ts') assert.doesNotMatch(source, /\btest\.fail\b/, file);
  }
});

test('only the fixture tests expect problems', () => {
  for (const spec of specs) {
    const source = read(join('tests', spec));
    if (spec !== 'fixtures.spec.ts') assert.doesNotMatch(source, /\bexpectedProblems\b/, spec);
    assert.doesNotMatch(source, /expectedProblems: \[(?!\/\^(console|page|left the origin): )/, spec);
  }
});

test('the browser is watched in every test', () => {
  assert.match(read('tests/fixtures.ts'), /\{ auto: true \},\n {2}\],\n\}\);/);
});

test('the accessibility checker is for development only', () => {
  const root = JSON.parse(read('../../package.json'));
  assert.ok(root.devDependencies['@axe-core/playwright']);
  for (const name of ['@axe-core/playwright', 'axe-core']) assert.equal(root.dependencies[name], undefined, name);
});

test('the browser image matches the package version', () => {
  const version = JSON.parse(read('../../package.json')).devDependencies['@playwright/test'];
  assert.match(read('Dockerfile'), new RegExp(`^FROM \\S+:v${version.replaceAll('.', '\\.')}-noble@sha256:[0-9a-f]{64}$`, 'm'));
});

test('both images install from one step', () => {
  const install = (path: string) => read(path).match(/^FROM [\s\S]*?\nRUN npm ci\n/)?.[0];
  assert.ok(install('Dockerfile'));
  assert.equal(install('Dockerfile'), install('../accounting/Dockerfile'));
});

test('the browser image has every package the tests import', () => {
  const files = ['playwright.config.ts', ...sources.map((file) => join('tests', file))];
  const imported = files.flatMap((file) => [...read(file).matchAll(/from '((?!\.|node:)(?:@[^/']+\/)?[^/']+)/g)].map((found) => found[1] ?? ''));
  assert.notEqual(imported.length, 0);
  for (const name of imported) {
    assert.match(read('Dockerfile'), new RegExp(`^COPY --from=deps /work/node_modules/${name.split('/')[0]} `, 'm'), name);
  }
});
