import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const copy = {
  file: new URL('../../../../proto/magntre/payroll/v1/payroll.proto', import.meta.url),
  from: 'magntre/contract-accounting',
  commit: '22101515c0f57e95552e14299bc63227c9faef2aad18957d78ce89150e0e1928',
  sha256: 'bdde86313614b83277dfc6693c173a85a95d007702fa2a586523eaae4224b3f9',
};

test('the contract copy is unchanged; take a change from its repository', () => {
  const sha256 = createHash('sha256').update(readFileSync(copy.file)).digest('hex');
  assert.equal(sha256, copy.sha256, `differs from ${copy.from} at ${copy.commit}`);
});
