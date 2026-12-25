import assert from 'node:assert/strict';
import test from 'node:test';
import { hashCode, newCode } from './code.ts';

test('a code carries its 80 bits in four groups of letters that are hard to misread', () => {
  assert.equal(newCode(Buffer.from('00443214c74254b635cf', 'hex')), '0123-4567-89AB-CDEF');
  assert.equal(newCode(new Uint8Array(10).fill(255)), 'ZZZZ-ZZZZ-ZZZZ-ZZZZ');
  assert.match(newCode(), /^([0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}$/);
  assert.notEqual(newCode(), newCode());
});

test('a code is the same however it is typed', () => {
  assert.deepEqual(hashCode(' o1il abcd-EFGH jkmn '), hashCode('0111-ABCD-EFGH-JKMN'));
  assert.notDeepEqual(hashCode('0111-ABCD-EFGH-JKMN'), hashCode('0111-ABCD-EFGH-JKMP'));
  assert.equal(hashCode('x').length, 32);
});
