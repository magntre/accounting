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
  } finally {
    rmSync(folder, { recursive: true });
  }
});
