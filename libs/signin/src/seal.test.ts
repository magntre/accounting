import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SettingsError } from '../../database/src/settings.ts';
import { open, readKeys, seal } from './seal.ts';

const keyLine = (name: string, byte: number) => `${name} ${Buffer.alloc(32, byte).toString('base64')}`;
const owner = { tenant: 'one', user: 'two' };
const secret = Buffer.from('12345678901234567890');

test('the first key seals and every key in the file opens', () => {
  const old = readKeys(keyLine('old', 1));
  const both = readKeys(`${keyLine('new', 2)}\n${keyLine('old', 1)}\n`);
  const before = seal(old, owner, secret);
  assert.deepEqual(open(both, owner, before), secret);
  const after = seal(both, owner, secret);
  assert.equal(after.keyId, 'new');
  assert.throws(() => open(old, owner, after), /no key named new/);
});

test('a sealed secret differs every time and opens only for its own owner and key', () => {
  const keys = readKeys(keyLine('one', 1));
  const sealed = seal(keys, owner, secret);
  assert.equal(sealed.sealed.length, 12 + 16 + 20);
  assert.notDeepEqual(seal(keys, owner, secret).sealed, sealed.sealed);
  assert.throws(() => open(keys, { ...owner, user: 'three' }, sealed));
  assert.throws(() => open(keys, { ...owner, tenant: 'three' }, sealed));
  assert.throws(() => open(readKeys(keyLine('one', 2)), owner, sealed));
});

test('a key file with no key, a short key or a name twice is refused', () => {
  for (const text of ['', 'one short', `${keyLine('one', 1)}\n${keyLine('one', 2)}`, `One ${'A'.repeat(43)}=`, `one ${Buffer.alloc(31).toString('base64')}`, `one ${Buffer.alloc(33).toString('base64')}`]) {
    assert.throws(() => readKeys(text), SettingsError);
  }
});
