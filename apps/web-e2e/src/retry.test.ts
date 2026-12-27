import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '../../..');

const attempts = (failures: number) => {
  const folder = mkdtempSync(join(tmpdir(), 'retry-'));
  const command = `echo >> ${folder}/tries; [ $(wc -l < ${folder}/tries) -gt ${failures} ] || exit 7`;
  const ran = spawnSync('sh', ['ci/retry.sh', 'sh', '-c', command], {
    cwd: root,
    env: { ...process.env, RETRY_PAUSES: '0 0' },
  });
  const tries = readFileSync(join(folder, 'tries'), 'utf8').length;
  rmSync(folder, { recursive: true });
  return { status: ran.status, tries };
};

test('a command that fails twice is run a third time', () => {
  assert.deepEqual(attempts(2), { status: 0, tries: 3 });
});

test('a command that keeps failing is run three times and fails the step with its own code', () => {
  assert.deepEqual(attempts(3), { status: 7, tries: 3 });
});
