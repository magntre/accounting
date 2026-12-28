import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('check-output.ts', import.meta.url));

test('the build fails on a broken or missing page and passes a sound one', () => {
  const folder = mkdtempSync(join(tmpdir(), 'output-'));
  const run = () => spawnSync(process.execPath, [script, folder], { encoding: 'utf8' });
  try {
    assert.match(run().stderr, /index\.html is missing/);
    writeFileSync(join(folder, 'index.html'), '<app-root ngCspNonce="__CSP_NONCE__"></app-root><script>go()</script>');
    assert.match(run().stderr, /index\.html has an inline script/);
    assert.equal(run().status, 1);
    writeFileSync(join(folder, 'index.html'), '<app-root ngCspNonce="__CSP_NONCE__"></app-root>');
    assert.match(run().stderr, /licence of the font is missing/);
    assert.equal(run().status, 1);
    writeFileSync(join(folder, 'source-sans-3-licence.txt'), 'SIL Open Font License');
    assert.equal(run().status, 0);
    const angular = join(folder, 'angular.json');
    writeFileSync(angular, JSON.stringify({ projects: { web: { architect: { build: { options: { budgets: [{ type: 'initial', maximumError: '1kB' }] } } } } } }));
    const weigh = () => spawnSync(process.execPath, [script, folder, angular], { encoding: 'utf8' });
    assert.match(weigh().stderr, /names no script to weigh/);
    writeFileSync(join(folder, 'index.html'), '<app-root ngCspNonce="__CSP_NONCE__"></app-root><script src="/main.js"></script>');
    assert.match(weigh().stderr, /names main\.js, which is missing/);
    writeFileSync(join(folder, 'main.js'), 'x'.repeat(400));
    assert.equal(weigh().stdout, 'First load 0.40 kB of 1.00 kB, 0.60 kB left\n');
  } finally {
    rmSync(folder, { recursive: true });
  }
});
