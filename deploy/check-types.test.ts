import assert from 'node:assert/strict';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '..');
const read = (path: string) => JSON.parse(readFileSync(join(root, path), 'utf8'));

const settings = (config: string) => {
  const { compilerOptions = {}, include, ...rest } = read(config);
  const sources: string[] = include.map((pattern: string) => relative(root, join(root, dirname(config), pattern)));
  return { options: JSON.stringify({ ...compilerOptions, ...rest, extends: relative(root, join(root, dirname(config), rest.extends)) }), sources };
};

const inCi: string[] = read('deploy/project.json').targets['check-types'].options.commands;
const groups = inCi.filter((command) => command.includes(' deploy/types/')).map((command) => settings(command.split(' ').at(-1)!));

function builtByAngular(config: string): boolean {
  const directory = dirname(config);
  if (basename(config) !== 'tsconfig.app.json' || !existsSync(join(root, directory, 'angular.json'))) return false;
  const [project] = Object.values<any>(read(`${directory}/angular.json`).projects);
  return project.architect.build.options.tsConfig === 'tsconfig.app.json' && read(`${directory}/project.json`).targets.build.options.commands[0] === 'ng build';
}

function inAGroup(config: string): boolean {
  const wanted = settings(config);
  return groups.some((group) => group.options === wanted.options && wanted.sources.every((source) => group.sources.includes(source)));
}

const neverInCi = ['tools/rehearsal/tsconfig.json'];

test('CI checks the types of every tsconfig in the workspace', () => {
  const configs = globSync(['apps/*/tsconfig.json', 'apps/*/tsconfig.app.json', 'libs/*/tsconfig.json', 'tools/*/tsconfig.json', 'deploy/tsconfig.json'], { cwd: root });
  assert.ok(configs.length > 20);
  assert.deepEqual(
    configs.filter((config) => !neverInCi.includes(config) && !inCi.includes(`tsc -p ${config}`) && !builtByAngular(config) && !inAGroup(config)),
    [],
  );
});

test('CI runs the merged type check and every build', () => {
  assert.match(readFileSync(join(root, 'ci/build.sh'), 'utf8'), /^\.\/dev nx run-many -t check-types test build --output-style=static$/m);
});
