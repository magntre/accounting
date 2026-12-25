import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const copy = {
  file: new URL('../../../../proto/magntre/bank/v1/bank.proto', import.meta.url),
  from: 'magntre/contract-accounting',
  commit: '0d9f8ce58486afee2d3bbca25cc3f8d7c8b76cb706c062b2bb856697d2ee31dc',
  sha256: 'd480543f6be957f0315f509480d56ec6b5d7aede397aab57e5c64b1cd6296e6b',
};

test('the contract copy is unchanged; take a change from its repository', () => {
  const sha256 = createHash('sha256').update(readFileSync(copy.file)).digest('hex');
  assert.equal(sha256, copy.sha256, `differs from ${copy.from} at ${copy.commit}`);
});
