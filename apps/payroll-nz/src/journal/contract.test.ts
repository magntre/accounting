import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const copy = {
  file: new URL('../../../../proto/magntre/payroll/v1/payroll.proto', import.meta.url),
  from: 'magntre/contract-accounting',
  commit: '2cf0982b38a7a632540bc6c75e7355c7489bb9417ec66ce5a3382fae42ebd01d',
  sha256: 'd1cb54670d68b3289e7ce844393370c8f171ea59bfe980bf650c49b8ad624bd9',
};

test('the contract copy is unchanged; take a change from its repository', () => {
  const sha256 = createHash('sha256').update(readFileSync(copy.file)).digest('hex');
  assert.equal(sha256, copy.sha256, `differs from ${copy.from} at ${copy.commit}`);
});
