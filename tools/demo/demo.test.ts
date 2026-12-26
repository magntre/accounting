import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

const script = join(import.meta.dirname, 'demo');

const fakeDocker = `#!/bin/sh
echo "docker $*" >> "$CALLS"
case "$*" in
  "volume inspect -f "*) echo "\${LABEL-1}" ;;
  "volume inspect "*) [ -n "\${VOLUME:-}" ] ;;
  "ps "*) printf %s "\${CONTAINERS:-}" ;;
  *" down "*) [ -z "\${STUCK:-}" ] ;;
esac
`;

const fakeGit = `#!/bin/sh
echo "git $*" >> "$CALLS"
case "$*" in
  *"branch --show-current") echo "\${BRANCH-main}" ;;
  *"status --porcelain") printf %s "\${CHANGES:-}" ;;
esac
`;

function sandbox(t: TestContext, home: 'none' | 'ours' | 'foreign') {
  const root = mkdtempSync(join(tmpdir(), 'demo-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'docker'), fakeDocker, { mode: 0o755 });
  writeFileSync(join(root, 'git'), fakeGit, { mode: 0o755 });
  writeFileSync(join(root, 'calls'), '');
  const data = join(root, '.magntre-demo');
  if (home !== 'none') mkdirSync(join(data, 'demo'), { recursive: true });
  if (home === 'ours') writeFileSync(join(data, 'demo/mark'), '');
  return {
    data,
    run(command: string, env: Record<string, string> = {}, input = 'yes\n') {
      const { status, stderr } = spawnSync('sh', [script, command], {
        env: { PATH: `${root}:/usr/bin:/bin`, HOME: root, CALLS: join(root, 'calls'), ...env },
        input,
        encoding: 'utf8',
      });
      const changes = readFileSync(join(root, 'calls'), 'utf8')
        .split('\n')
        .filter((call) => /^docker .*\b(down|stop|rm|up|run)\b|^git .*\bpull\b/.test(call));
      return { status, stderr, changes };
    },
  };
}

const foreign = [
  ['a home the demo did not make', 'foreign', {}],
  ['a volume the demo did not make', 'none', { VOLUME: 'yes', LABEL: '' }],
  ['a Compose project the demo did not make', 'none', { CONTAINERS: 'abc' }],
] as const;

for (const [what, home, env] of foreign) {
  test(`touches nothing beside ${what}`, (t) => {
    const demo = sandbox(t, home);
    for (const command of ['start', 'stop', 'reset', 'remove']) {
      const { status, stderr, changes } = demo.run(command, env);
      assert.equal(status, 1, command);
      assert.match(stderr, /the demo did not make/, command);
      assert.deepEqual(changes, [], command);
    }
    assert.equal(existsSync(demo.data), home === 'foreign');
  });
}

test('removes nothing without a yes', (t) => {
  const demo = sandbox(t, 'ours');
  const { status, changes } = demo.run('remove', { VOLUME: 'yes' }, 'no\n');
  assert.equal(status, 1);
  assert.deepEqual(changes, []);
  assert.ok(existsSync(demo.data));
});

test('removes its containers, volume, image and home', (t) => {
  const demo = sandbox(t, 'ours');
  const { status, changes } = demo.run('remove', { VOLUME: 'yes' });
  assert.equal(status, 0);
  assert.deepEqual(changes, [
    'docker compose -p magntre-demo down --volumes --remove-orphans',
    'docker volume rm magntre-demo_database',
    'docker image rm magntre-accounting:magntre-demo',
  ]);
  assert.ok(!existsSync(demo.data));
});

test('does not remove or start again when the demo will not stop', (t) => {
  const demo = sandbox(t, 'ours');
  const { status, changes } = demo.run('reset', { VOLUME: 'yes', STUCK: 'yes' });
  assert.equal(status, 1);
  assert.deepEqual(changes, ['docker compose -p magntre-demo down --volumes --remove-orphans']);
  assert.ok(existsSync(demo.data));
});

test('says so when there is no demo to remove', (t) => {
  const { status, stderr, changes } = sandbox(t, 'none').run('remove');
  assert.equal(status, 1);
  assert.match(stderr, /no demo to remove/);
  assert.deepEqual(changes, []);
});

test('updates only a clean checkout of main', (t) => {
  const demo = sandbox(t, 'ours');
  for (const env of [{ BRANCH: 'other' }, { CHANGES: ' M file' }] as Record<string, string>[]) {
    const { status, changes } = demo.run('update', env);
    assert.equal(status, 1);
    assert.deepEqual(changes, []);
  }
});
