import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, mock } from 'node:test';
import { connect } from 'node:tls';
import { certificate } from '../../../platform/src/test-certificates.ts';
import { SettingsError, type Env } from '../../../database/src/settings.ts';
import { serveRenewals, tlsOptions, watchCertificate, webServerSettings } from './settings.ts';

const directory = mkdtempSync(join(tmpdir(), 'server-settings-'));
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
  OTHER_WEB_CERT: written('cert.pem', leaf.cert),
  OTHER_WEB_KEY: written('key.pem', leaf.key),
  OTHER_WEB_LISTEN: '[::]:8443',
  OTHER_WEB_ORIGIN: 'https://localhost',
  OTHER_WEB_ROOT: join(directory, 'public'),
};
const read = (given: Env) => webServerSettings(given, 'OTHER', Date.now());

test('every setting is read under the prefix of the app', () => {
  const settings = read({ ...env, OTHER_WEB_JSON_BYTES: '10', OTHER_SESSION_HOURS: '2' });
  assert.deepEqual([settings.jsonBytes, settings.sessions.hours, settings.origin.host], [10, 2, 'localhost']);
  assert.deepEqual(settings.warnings.map((warning) => warning.split(' ')[1]), ['OTHER_WEB_CERT', 'OTHER_SIGNIN_PROVIDERS']);
});

test('a wrong setting is refused by the name the app gives it', () => {
  const cases: [string, string | undefined][] = [
    ['OTHER_WEB_CERT', undefined],
    ['OTHER_WEB_KEY', written('junk.pem', 'junk')],
    ['OTHER_WEB_LISTEN', '8443'],
    ['OTHER_WEB_ORIGIN', 'http://localhost'],
    ['OTHER_WEB_ORIGIN', 'https://app.example'],
    ['OTHER_WEB_ROOT', join(directory, 'nowhere')],
    ['OTHER_WEB_KEY', written('public/copied.pem', leaf.key)],
    ['OTHER_WEB_REQUEST_SECONDS', '1.5'],
    ['OTHER_WEB_HEADERS_SECONDS', '31'],
    ['OTHER_WEB_SIGNIN_PER_ADDRESS', '0'],
    ['OTHER_WEB_API_PER_SESSION', '0'],
    ['OTHER_SESSION_IDLE_MINUTES', '1'],
  ];
  for (const [name, value] of cases) {
    assert.throws(
      () => read({ ...env, [name]: value }),
      (error: Error) => error instanceof SettingsError && error.message.includes(name),
      `${name}=${value}`,
    );
  }
});

test('a certificate or key reached through the served folder is refused, though a link leads out of it', () => {
  symlinkSync(directory, join(directory, 'public/linked'));
  for (const [name, file] of [['OTHER_WEB_CERT', 'cert.pem'], ['OTHER_WEB_KEY', 'key.pem']]) {
    symlinkSync(join(directory, file), join(directory, 'public', file));
    for (const path of [`public/${file}`, `public/linked/${file}`]) {
      assert.throws(() => read({ ...env, [name]: join(directory, path) }), new RegExp(`${name} must not be under`), path);
    }
  }
});

function renewing() {
  return read({ ...env, OTHER_WEB_CERT: written('renewing.pem', leaf.cert), OTHER_WEB_KEY: written('renewing.key', leaf.key) });
}

test('a certificate that runs out while serving is warned about each day', () => {
  mock.timers.enable({ apis: ['setInterval'] });
  const day = 86_400_000;
  let now = 0;
  const warnings: string[] = [];
  const settings = { ...renewing(), expires: new Date(20 * day).toUTCString() };
  let onDisk = settings;
  const stop = watchCertificate('OTHER', { ...settings, reread: () => onDisk }, () => now, () => {}, (warning) => warnings.push(warning));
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
    warnings.map((warning) => warning.split(' ').slice(1, 3).join(' ')),
    ['OTHER_WEB_CERT expires', 'OTHER_WEB_CERT expires', 'OTHER_WEB_CERT expired'],
  );
});

test('a renewed certificate is taken up while serving, and one that cannot be used is not', () => {
  mock.timers.enable({ apis: ['setInterval'] });
  const settings = renewing();
  const applied: Buffer[] = [];
  const warnings: string[] = [];
  const stop = watchCertificate('OTHER', settings, Date.now, ({ cert }) => applied.push(cert), (warning) => warnings.push(warning));
  const next = certificate('localhost', 'ec', authority);
  const tick = () => mock.timers.tick(60_000);
  tick();
  written('renewing.pem', next.cert);
  tick();
  tick();
  assert.deepEqual([applied.length, warnings.length], [0, 1]);
  assert.match(warnings[0], /OTHER_WEB_KEY is not the key.*is kept/);
  written('renewing.key', next.key);
  tick();
  tick();
  assert.deepEqual(applied, [next.cert]);
  rmSync(join(directory, 'renewing.key'));
  tick();
  assert.match(warnings[1], /OTHER_WEB_KEY cannot be read/);
  stop();
  written('renewing.key', leaf.key);
  written('renewing.pem', leaf.cert);
  tick();
  mock.timers.reset();
  assert.equal(applied.length, 1);
  assert.throws(() => settings.reread(Date.now() + 3 * 86_400_000), /expired/);
  rmSync(join(directory, 'renewing.key'));
  symlinkSync(written('public/renewing.key', leaf.key), join(directory, 'renewing.key'));
  assert.throws(() => settings.reread(Date.now()), /must not be under OTHER_WEB_ROOT/);
  rmSync(join(directory, 'renewing.key'));
  const elsewhere = certificate('other.example', 'ec', authority, true);
  written('renewing.pem', elsewhere.cert);
  written('renewing.key', elsewhere.key);
  assert.throws(() => settings.reread(Date.now()), /not for the host of OTHER_WEB_ORIGIN/);
});

test('a server given a renewed certificate serves it to the next connection, still over TLS 1.3 only', async (t) => {
  mock.timers.enable({ apis: ['setInterval'] });
  const settings = renewing();
  const server = createServer(tlsOptions(settings));
  const lines: string[] = [];
  const stop = serveRenewals('OTHER', server, settings, Date.now, (line) => lines.push(line));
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
