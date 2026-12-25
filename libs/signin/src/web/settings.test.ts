import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, mock } from 'node:test';
import { certificate } from '../../../platform/src/test-certificates.ts';
import { SettingsError, type Env } from '../../../database/src/settings.ts';
import { watchExpiry, webServerSettings } from './settings.ts';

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

test('a certificate that runs out while serving is warned about each day', () => {
  mock.timers.enable({ apis: ['setInterval'] });
  const day = 86_400_000;
  let now = 0;
  const warnings: string[] = [];
  const stop = watchExpiry('OTHER', new Date(20 * day).toUTCString(), () => now, (warning) => warnings.push(warning));
  for (const at of [1, 7, 19, 21]) {
    now = at * day;
    mock.timers.tick(day);
  }
  stop();
  mock.timers.tick(day);
  mock.timers.reset();
  assert.deepEqual(
    warnings.map((warning) => warning.split(' ').slice(1, 3).join(' ')),
    ['OTHER_WEB_CERT expires', 'OTHER_WEB_CERT expires', 'OTHER_WEB_CERT expired'],
  );
});
