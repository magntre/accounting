import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const copy = {
  file: new URL('../../../../proto/magntre/payment/v1/payment.proto', import.meta.url),
  from: 'magntre/contract-payment',
  commit: '24080388f807f18aba772e8382e1f0ca83bcc9a1114217f1b875006d1574a772',
  sha256: 'a709f5cfefb56cf7545630fa9e827c2dba1fe4e1c2adb9058c8bd83648760aa5',
};

test('the contract copy is unchanged; take a change from its repository', () => {
  const sha256 = createHash('sha256').update(readFileSync(copy.file)).digest('hex');
  assert.equal(sha256, copy.sha256, `differs from ${copy.from} at ${copy.commit}`);
});
