import assert from 'node:assert/strict';
import test from 'node:test';
import { clientAddress, proxySettings } from './client.ts';

const proxies = proxySettings(
  { APP_WEB_TRUSTED_PROXIES: '192.0.2.1, 10.0.0.0/8,2001:db8::1', APP_WEB_CLIENT_HEADER: 'X-Forwarded-For' },
  'APP',
);
const from = (remoteAddress: string, named?: string, trusted = proxies) =>
  clientAddress({ socket: { remoteAddress } as never, headers: named === undefined ? {} : { 'x-forwarded-for': named } }, trusted);

test('the named header is read only from a trusted proxy, and only its last address', () => {
  assert.equal(from('192.0.2.1', '198.51.100.9, 203.0.113.7'), '203.0.113.7');
  assert.equal(from('::ffff:10.2.3.4', '2001:db8:1:2::9'), '2001:db8:1:2::/64');
  assert.equal(from('2001:db8::1', '203.0.113.7'), '203.0.113.7');
  assert.equal(from('192.0.2.2', '203.0.113.7'), '192.0.2.2');
  assert.equal(from('192.0.2.1', 'unknown'), '192.0.2.1');
  assert.equal(from('192.0.2.1'), '192.0.2.1');
  assert.equal(clientAddress({ socket: { remoteAddress: '192.0.2.1' } as never, headers: { 'x-forwarded-for': '203.0.113.7' } }, undefined), '192.0.2.1');
});

test('proxies and their header are set together and written properly', () => {
  assert.equal(proxySettings({}, 'APP'), undefined);
  for (const [list, header] of [
    ['192.0.2.1', ''],
    ['', 'X-Forwarded-For'],
    ['proxy.example', 'X-Forwarded-For'],
    ['10.0.0.0/33', 'X-Forwarded-For'],
    ['10.0.0.0/0', 'X-Forwarded-For'],
    ['10.0.0.0/8/8', 'X-Forwarded-For'],
    ['192.0.2.1', 'cookie'],
    ['192.0.2.1', 'two words'],
  ]) {
    assert.throws(() => proxySettings({ APP_WEB_TRUSTED_PROXIES: list, APP_WEB_CLIENT_HEADER: header }, 'APP'), /APP_WEB_/, `${list} ${header}`);
  }
});
