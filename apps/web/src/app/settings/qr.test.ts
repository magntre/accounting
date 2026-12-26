import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encode } from 'uqr';
import { qrDrawing } from './qr.ts';

test('the drawing is the code of the address given, row by row, inside a quiet border', () => {
  const address = 'otpauth://totp/Accounting:robin?secret=JBSWY3DPEHPK3PXP';
  const { size, path } = qrDrawing(address);
  const drawn = [...path.matchAll(/M(\d+) (\d+)h1v1h-1z/g)].map(([, x, y]) => `${x},${y}`);
  const { data } = encode(address, { ecc: 'M', border: 4 });

  assert.equal(size, data.length);
  assert.deepEqual(drawn, data.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`${x},${y}`] : []))));
  assert.ok(drawn.every((at) => at.split(',').every((each) => Number(each) >= 4 && Number(each) < size - 4)));
  assert.notEqual(qrDrawing(address.replace('robin', 'kim')).path, path);
});
