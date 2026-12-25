import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const copy = {
  file: new URL('../../../../proto/magntre/invoices/v1/invoices.proto', import.meta.url),
  from: 'magntre/contract-accounting',
  commit: 'a1d65a9f3099e6ca519b7e980cad3a02707e84cbc83a007578a381cfe606f329',
  sha256: '37260a0422dfa89ae983f1f0035ca94b07dd1aa099743b0e8ec7bd5c06f55ec3',
};

test('the contract copy is unchanged; take a change from its repository', () => {
  const sha256 = createHash('sha256').update(readFileSync(copy.file)).digest('hex');
  assert.equal(sha256, copy.sha256, `differs from ${copy.from} at ${copy.commit}`);
});
