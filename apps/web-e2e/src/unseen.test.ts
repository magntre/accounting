import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '../../..');

const skipped = (...paths: string[]) =>
  spawnSync('sh', ['-c', '. apps/web-e2e/unseen.sh && no_path_reaches_a_browser'], {
    cwd: root,
    input: `${paths.join('\n')}\n`,
  }).status === 0;

test('a change the browser cannot see skips the browser tests', () => {
  assert.ok(
    skipped(
      'libs/payroll-nz/src/pay.ts',
      'apps/payroll-nz/src/main.ts',
      'apps/payroll-nz-web/src/main.ts',
      'apps/connection-test/src/main.ts',
      'deploy/compose.yaml',
      'docs/dev/README.md',
      'AGENTS.md',
    ),
  );
});

test('any other path runs the browser tests', () => {
  for (const path of [
    'apps/web/src/main.ts',
    'apps/web/src/help.md',
    'apps/web-e2e/unseen.sh',
    'apps/accounting/test/roles.sql',
    'libs/ledger/proto/ledger.proto',
    'libs/new-library/index.ts',
    'ci/browser.sh',
    'dev',
    'package-lock.json',
    '.dockerignore',
    '"docs/quoted name.md"',
    '',
  ]) {
    assert.ok(!skipped(path), path);
    assert.ok(!skipped('docs/a.md', path, 'deploy/check'), path);
  }
});

test('whatever goes into an image runs the browser tests', () => {
  for (const dockerfile of ['apps/accounting/Dockerfile', 'apps/web-e2e/Dockerfile']) {
    const copied = [...readFileSync(join(root, dockerfile), 'utf8').matchAll(/^COPY (?!--)(.+) \S+$/gm)];
    const inputs = [dockerfile, ...copied.flatMap(([, sources]) => sources!.split(' '))];
    for (const input of inputs) {
      assert.ok(!skipped(input), `${dockerfile}: ${input}`);
      if (statSync(join(root, input)).isDirectory()) assert.ok(!skipped(`${input}/page.md`), `${dockerfile}: ${input}`);
    }
  }
});

test('the check skips only a pull request that compares clean', (context) => {
  const work = mkdtempSync(join(tmpdir(), 'unseen-'));
  context.after(() => rmSync(work, { recursive: true, force: true }));
  const repository = join(work, 'repository');
  const identity = { GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid' };
  const env = { ...process.env, ...identity, GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid' };
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repository, env, stdio: 'pipe' });
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(repository, path)), { recursive: true });
    writeFileSync(join(repository, path), text);
  };
  const commit = () => {
    git('add', '--all');
    git('commit', '--quiet', '--message', 'change');
  };
  const check = (event: string) =>
    execFileSync('sh', ['ci/browser.sh'], {
      cwd: repository,
      env: { ...env, GITHUB_EVENT_NAME: event },
      encoding: 'utf8',
      stdio: 'pipe',
    });

  mkdirSync(repository);
  git('init', '--quiet', '--initial-branch', 'main');
  for (const file of ['ci/browser.sh', 'apps/web-e2e/unseen.sh']) cpSync(join(root, file), join(repository, file));
  write('dev', '#!/bin/sh\necho ran\n');
  execFileSync('chmod', ['+x', join(repository, 'dev')]);
  write('apps/web/main.ts', 'main');
  write('docs/a.md', 'a');
  commit();
  git('remote', 'add', 'origin', repository);

  git('switch', '--quiet', '--create', 'change');
  write('docs/b.md', 'b');
  commit();
  assert.match(check('pull_request'), /skipped/);
  assert.equal(check('push'), 'ran\n');

  renameSync(join(repository, 'apps/web/main.ts'), join(repository, 'docs/main.ts'));
  commit();
  assert.equal(check('pull_request'), 'ran\n');

  git('reset', '--quiet', '--hard', 'HEAD~1');
  git('remote', 'set-url', 'origin', join(work, 'missing'));
  assert.equal(check('pull_request'), 'ran\n');
});
