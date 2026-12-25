import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const copy = {
  file: new URL('../../../../proto/magntre/filing/v1/filing.proto', import.meta.url),
  from: 'magntre/contract-filing',
  commit: '40e6e2e26c2dbf1d69d2d87a5302e91d33e3a6db515b35dcd4e41d21cf752be6',
  sha256: 'eff8b9fd3471676f24bcb05c410ae41284befd5ecadfb86f2ba6feb014440d93',
};

test('the contract copy is unchanged; take a change from its repository', () => {
  const sha256 = createHash('sha256').update(readFileSync(copy.file)).digest('hex');
  assert.equal(sha256, copy.sha256, `differs from ${copy.from} at ${copy.commit}`);
});
