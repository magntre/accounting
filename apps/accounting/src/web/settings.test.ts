import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { certificate } from '../../../../libs/platform/src/test-certificates.ts';
import { SettingsError, type Env } from '../settings.ts';
import { webSettings } from './settings.ts';
import { hostOptions } from '../../../../libs/signin/src/web/host.ts';

const directory = mkdtempSync(join(tmpdir(), 'web-settings-'));
after(() => rmSync(directory, { recursive: true }));

const authority = certificate('ca', 'ec');
const leaf = certificate('localhost', 'ec', authority);
const written = (name: string, content: Buffer | string) => {
  writeFileSync(join(directory, name), content);
  return join(directory, name);
};
mkdirSync(join(directory, 'public'));
written('public/index.html', '<app-root></app-root>');

const env: Env = {
  ACCOUNTING_WEB_CERT: written('cert.pem', leaf.cert),
  ACCOUNTING_WEB_KEY: written('key.pem', leaf.key),
  ACCOUNTING_WEB_LISTEN: '[::]:8443',
  ACCOUNTING_WEB_ORIGIN: 'https://localhost',
  ACCOUNTING_WEB_ROOT: join(directory, 'public'),
};

test('settings are read, with their defaults', () => {
  const settings = webSettings(env);
  assert.deepEqual([settings.host, settings.port, settings.jsonBytes, settings.csvBytes], ['::', 8443, 16384, 262144]);
  assert.equal(settings.signInPerAddress, 10);
  assert.equal(settings.apiPerSession, 300);
  assert.deepEqual([settings.apiPerAddress, settings.connections, settings.connectionsPerAddress], [1200, 1000, 200]);
  assert.equal(settings.proxies, undefined);
  assert.equal((hostOptions(settings).httpsOptions as { handshakeTimeout: number }).handshakeTimeout, 10_000);
  const behind = webSettings({ ...env, ACCOUNTING_WEB_TRUSTED_PROXIES: '192.0.2.1', ACCOUNTING_WEB_CLIENT_HEADER: 'X-Forwarded-For' });
  assert.equal(behind.proxies?.header, 'x-forwarded-for');
  assert.ok(behind.proxies?.trusted.check('192.0.2.1'));
  assert.deepEqual(settings.sessions, { idleMinutes: 30, hours: 12 });
  assert.equal(settings.origin.host, 'localhost');
  assert.equal(webSettings({ ...env, ACCOUNTING_WEB_REQUEST_SECONDS: '5' }).headersSeconds, 5);
  assert.equal(webSettings({ ...env, ACCOUNTING_WEB_JSON_BYTES: '10' }).jsonBytes, 10);
});

test('the one business the installation delivers for is read from its file, when one is named', () => {
  const tenant = '6f1c9e2a-3b4d-4c5e-8f90-123456789abc';
  assert.equal(webSettings(env).tenant, null);
  assert.equal(webSettings({ ...env, ACCOUNTING_TENANT_FILE: written('tenant', `${tenant}\n`) }).tenant, tenant);
  assert.throws(() => webSettings({ ...env, ACCOUNTING_TENANT_FILE: written('other', 'acme') }), /does not hold a tenant id/);
  assert.throws(() => webSettings({ ...env, ACCOUNTING_TENANT_FILE: join(directory, 'none') }), /cannot be read/);
});

test('a certificate close to its end is warned about, and an expired one refused', () => {
  assert.match(webSettings(env).warnings[0], /expires/);
  assert.throws(() => webSettings(env, Date.now() + 3 * 86_400_000), /expired/);
  assert.throws(() => webSettings(env, Date.now() - 3 * 86_400_000), /not yet valid/);
});

test('every wrong setting is refused by its name', () => {
  const cases: [string, string | undefined][] = [
    ['ACCOUNTING_WEB_CERT', undefined],
    ['ACCOUNTING_WEB_KEY', written('other.pem', certificate('localhost', 'ec', authority).key)],
    ['ACCOUNTING_WEB_KEY', written('junk.pem', 'junk')],
    ['ACCOUNTING_WEB_LISTEN', '8443'],
    ['ACCOUNTING_WEB_LISTEN', '0.0.0.0:70000'],
    ['ACCOUNTING_WEB_ORIGIN', 'http://books.example'],
    ['ACCOUNTING_WEB_ORIGIN', 'https://books.example/'],
    ['ACCOUNTING_WEB_ORIGIN', 'https://Books.example'],
    ['ACCOUNTING_WEB_ORIGIN', 'https://books.example'],
    ['ACCOUNTING_WEB_ORIGIN', 'https://127.0.0.1'],
    ['ACCOUNTING_WEB_ORIGIN', 'https://[::1]:8443'],
    ['ACCOUNTING_WEB_ROOT', join(directory, 'nowhere')],
    ['ACCOUNTING_WEB_CSV_BYTES', '0'],
    ['ACCOUNTING_WEB_SIGNIN_PER_ADDRESS', '0'],
    ['ACCOUNTING_WEB_API_PER_SESSION', '0'],
    ['ACCOUNTING_WEB_API_PER_ADDRESS', '0'],
    ['ACCOUNTING_WEB_CONNECTIONS', '0'],
    ['ACCOUNTING_WEB_CONNECTIONS_PER_ADDRESS', '0'],
    ['ACCOUNTING_WEB_CLIENT_HEADER', 'X-Forwarded-For'],
    ['ACCOUNTING_SESSION_IDLE_MINUTES', '1'],
    ['ACCOUNTING_SESSION_IDLE_MINUTES', '1441'],
    ['ACCOUNTING_WEB_KEY', written('public/key.pem', leaf.key)],
    ['ACCOUNTING_WEB_KEY', written('public/..key.pem', leaf.key)],
    ['ACCOUNTING_WEB_HEADERS_SECONDS', '31'],
    ['ACCOUNTING_WEB_REQUEST_SECONDS', '1.5'],
    ['ACCOUNTING_WEB_REQUEST_SECONDS', '3601'],
  ];
  for (const [name, value] of cases) {
    assert.throws(
      () => webSettings({ ...env, [name]: value }),
      (error: Error) => error instanceof SettingsError && error.message.includes(name),
      `${name}=${value}`,
    );
  }
});

test('the key that seals authenticator secrets is read from a file that is not served', () => {
  const line = `one ${Buffer.alloc(32, 7).toString('base64')}\n`;
  assert.equal(webSettings(env).authenticatorKeys, null);
  const read = webSettings({ ...env, ACCOUNTING_AUTHENTICATOR_KEY_FILE: written('authenticator.key', line) });
  assert.equal(read.authenticatorKeys?.[0].id, 'one');
  for (const path of [join(directory, 'missing.key'), written('public/served.key', line)]) {
    assert.throws(() => webSettings({ ...env, ACCOUNTING_AUTHENTICATOR_KEY_FILE: path }), SettingsError);
  }
});

test('assistants are off until switched on, and named hosts are plain host names', () => {
  assert.equal(webSettings(env).assistants, null);
  assert.equal(webSettings({ ...env, ACCOUNTING_ASSISTANTS: 'off' }).assistants, null);
  const key = written('assistants.key', `one ${Buffer.alloc(32, 7).toString('base64')}\n`);
  const on = { ...env, ACCOUNTING_ASSISTANTS: 'on', ACCOUNTING_AUTHENTICATOR_KEY_FILE: key };
  assert.throws(() => webSettings({ ...env, ACCOUNTING_ASSISTANTS: 'on' }), /ACCOUNTING_AUTHENTICATOR_KEY_FILE/);
  assert.deepEqual(webSettings(on).assistants, { clientHosts: ['claude.ai', 'chatgpt.com'] });
  assert.deepEqual(webSettings({ ...on, ACCOUNTING_ASSISTANT_HOSTS: 'a.example, b.example' }).assistants, {
    clientHosts: ['a.example', 'b.example'],
  });
  assert.throws(() => webSettings({ ...env, ACCOUNTING_ASSISTANTS: 'yes' }), SettingsError);
  for (const hosts of ['https://a.example', 'a.example/path', 'a.example,', '*.example', 'localhost', 'A.example', 'a.example:8443']) {
    assert.throws(() => webSettings({ ...on, ACCOUNTING_ASSISTANT_HOSTS: hosts }), SettingsError, hosts);
  }
});
