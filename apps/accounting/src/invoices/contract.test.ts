import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const copy = {
  file: new URL('../../../../proto/magntre/invoices/v1/invoices.proto', import.meta.url),
  from: 'magntre/contract-accounting',
  commit: 'e9626f113581fe5a82d1c59fb187c632f8da38c8dd8d2ff8a3729b9d55512586',
  sha256: 'e22214595a28219c9344b6bf284843ddbffc72c6e05680282e37632e73f9ea97',
};

test('the contract copy is unchanged; take a change from its repository', () => {
  const sha256 = createHash('sha256').update(readFileSync(copy.file)).digest('hex');
  assert.equal(sha256, copy.sha256, `differs from ${copy.from} at ${copy.commit}`);
});
