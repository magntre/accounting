import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const project = join(import.meta.dirname, '..');
const read = (path: string) => readFileSync(join(project, path), 'utf8');
const sources = readdirSync(join(project, 'tests'), { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts'));
const specs = sources.filter((file) => file.endsWith('.spec.ts'));
const pictures = readdirSync(join(project, 'pictures'), { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.pictures.ts'));

const namedFetch = /(?<!\broute\.)\bfetch\b/;

test('every spec takes test from the fixtures', () => {
  assert.notEqual(specs.length, 0);
  for (const spec of specs) {
    const source = read(join('tests', spec));
    assert.match(source, /import \{[^}]*\btest\b[^}]*\} from '\.\/fixtures\.ts'/, spec);
    assert.doesNotMatch(source, /['"](@playwright\/test|playwright|playwright-core|@axe-core\/playwright)(\/[^'"]*)?['"]/, spec);
  }
});

test('every picture is taken under the same watch as a spec', () => {
  assert.notEqual(pictures.length, 0);
  for (const file of pictures) {
    const source = read(join('pictures', file));
    assert.match(source, /import \{[^}]*\btest\b[^}]*\} from '\.\.\/tests\/fixtures\.ts'/, file);
    const imported = source.replace(/^import type [^'"]*['"][^'"]*['"];$/gm, '');
    assert.doesNotMatch(imported, /['"](@playwright\/test|playwright|playwright-core)(\/[^'"]*)?['"]/, file);
    assert.doesNotMatch(source, /\bwatched\b|\bexpectedProblems\b|\btest(\.\w+)*\.(skip|fixme|fail)\b/, file);
  }
});

test('no spec loosens a check', () => {
  for (const file of sources) {
    const source = read(join('tests', file));
    assert.doesNotMatch(source, /\bdisableRules\b|\.exclude\(/, file);
    assert.doesNotMatch(source, namedFetch, file);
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

test('the browser image takes its packages from the same install as the app image', () => {
  const stage = (path: string) => read(path).split('\n\n')[0]!.split('\n');
  const app = stage('../accounting/Dockerfile');
  const install = app.findIndex((line) => line.startsWith('RUN npm ci')) + 1;
  assert.deepEqual(stage('Dockerfile'), app.slice(0, install));
  for (const line of app.slice(install)) assert.match(line, /^COPY /);
});

test('the browser image holds every package its code imports, and theirs', () => {
  const copied = [...read('Dockerfile').matchAll(/^COPY --from=deps \/work\/node_modules\/(\S+) /gm)].map(([, name]) => name!);
  const { packages } = JSON.parse(read('../../package-lock.json'));
  const needed = copied.flatMap((name) => {
    const { dependencies, peerDependencies } = packages[`node_modules/${name}`];
    return Object.keys({ ...dependencies, ...peerDependencies });
  });
  const folders = ['.', '../accounting/test/provider', '../../libs/signin/test'];
  const imported = folders.flatMap((folder) =>
    readdirSync(join(project, folder), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts'))
      .flatMap((file) => [...read(join(folder, file)).matchAll(/(?:^(?:import|export)\b[^;'"]*?\bfrom\s*|^import\s*|\bimport\(\s*)['"]((?!\.|node:)[^'"]+)['"]/gm)])
      .map(([, name]) => name!),
  );
  assert.notEqual(imported.length, 0);
  for (const name of [...needed, ...imported]) assert.ok(copied.includes(name), name);
});
