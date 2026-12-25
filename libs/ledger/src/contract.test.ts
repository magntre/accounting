import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const copy = {
  file: new URL('../proto/ledger.proto', import.meta.url),
  from: 'magntre/contract-ledger',
  commit: '18f1420ac616f838c3612fdd55f4834c0f860d4c92dccc1c37af4496367301d9',
  sha256: 'f5a9bd1b37e29cb8a3df736e78781ca4a6fe8ec6b7fd8448022b3cec09f28e53',
};

test('the contract copy is unchanged; take a change from its repository', () => {
  const sha256 = createHash('sha256').update(readFileSync(copy.file)).digest('hex');
  assert.equal(sha256, copy.sha256, `differs from ${copy.from} at ${copy.commit}`);
});
