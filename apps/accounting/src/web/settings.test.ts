import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, mock } from 'node:test';
import { connect } from 'node:tls';
import { certificate } from '../../../../libs/platform/src/test-certificates.ts';
import { SettingsError, type Env } from '../settings.ts';
import { serveRenewals, tlsOptions, watchCertificate, webSettings } from './settings.ts';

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

function renewing() {
  const paths = { ...env, ACCOUNTING_WEB_CERT: written('renewing.pem', leaf.cert), ACCOUNTING_WEB_KEY: written('renewing.key', leaf.key) };
  return webSettings(paths);
}

test('a certificate that runs out while serving is warned about each day', () => {
  mock.timers.enable({ apis: ['setInterval'] });
  const day = 86_400_000;
  let now = 0;
  const warnings: string[] = [];
  const settings = { ...renewing(), expires: new Date(20 * day).toUTCString() };
  let onDisk = settings;
  const stop = watchCertificate({ ...settings, reread: () => onDisk }, () => now, () => {}, (warning) => warnings.push(warning));
  for (const at of [1, 7, 19, 21]) {
    now = at * day;
    mock.timers.tick(day);
  }
  onDisk = { ...settings, cert: Buffer.from('renewed'), expires: new Date(400 * day).toUTCString() };
  mock.timers.tick(day);
  stop();
  mock.timers.tick(day);
  mock.timers.reset();
  assert.deepEqual(
    warnings.map((warning) => warning.split(' ')[2]),
    ['expires', 'expires', 'expired'],
  );
});

test('a renewed certificate is taken up while serving, and one that cannot be used is not', () => {
  mock.timers.enable({ apis: ['setInterval'] });
  const settings = renewing();
  const applied: Buffer[] = [];
  const warnings: string[] = [];
  const stop = watchCertificate(settings, Date.now, ({ cert }) => applied.push(cert), (warning) => warnings.push(warning));
  const next = certificate('localhost', 'ec', authority);
  const tick = () => mock.timers.tick(60_000);
  tick();
  written('renewing.pem', next.cert);
  tick();
  tick();
  assert.deepEqual([applied.length, warnings.length], [0, 1]);
  assert.match(warnings[0], /ACCOUNTING_WEB_KEY is not the key.*is kept/);
  written('renewing.key', next.key);
  tick();
  tick();
  assert.deepEqual(applied, [next.cert]);
  rmSync(join(directory, 'renewing.key'));
  tick();
  assert.match(warnings[1], /ACCOUNTING_WEB_KEY cannot be read/);
  stop();
  written('renewing.key', leaf.key);
  written('renewing.pem', leaf.cert);
  tick();
  mock.timers.reset();
  assert.equal(applied.length, 1);
  assert.throws(() => settings.reread(Date.now() + 3 * 86_400_000), /expired/);
  rmSync(join(directory, 'renewing.key'));
  symlinkSync(written('public/renewing.key', leaf.key), join(directory, 'renewing.key'));
  assert.throws(() => settings.reread(Date.now()), /must not be under ACCOUNTING_WEB_ROOT/);
  rmSync(join(directory, 'renewing.key'));
});

test('a server given a renewed certificate serves it to the next connection, still over TLS 1.3 only', async (t) => {
  mock.timers.enable({ apis: ['setInterval'] });
  const settings = renewing();
  const server = createServer(tlsOptions(settings));
  const lines: string[] = [];
  const stop = serveRenewals(server, settings, Date.now, (line) => lines.push(line));
  t.after(() => {
    stop();
    mock.timers.reset();
    server.close();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const served = (maxVersion: 'TLSv1.2' | 'TLSv1.3' = 'TLSv1.3') =>
    new Promise<string>((resolve, reject) => {
      const socket = connect({ port, host: '127.0.0.1', servername: 'localhost', ca: authority.cert, maxVersion }, () => {
        resolve(socket.getPeerX509Certificate()!.fingerprint256);
        socket.destroy();
      });
      socket.on('error', reject);
    });
  const next = certificate('localhost', 'ec', authority);
  written('renewing.pem', next.cert);
  written('renewing.key', next.key);
  mock.timers.tick(60_000);
  assert.match(lines.join(), /"certificate":"reloaded"/);
  assert.equal(await served(), new X509Certificate(next.cert).fingerprint256);
  await assert.rejects(served('TLSv1.2'));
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
    ['ACCOUNTING_WEB_SIGNIN_PER_ADDRESS', '0'],
    ['ACCOUNTING_WEB_API_PER_SESSION', '0'],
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
