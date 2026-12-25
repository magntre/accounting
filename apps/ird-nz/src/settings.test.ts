import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { SettingsError } from '../../../libs/database/src/settings.ts';
import { listenSettings } from './settings.ts';

const folder = mkdtempSync(join(tmpdir(), 'ird-nz-'));
after(() => rmSync(folder, { recursive: true }));
function written(value: string): string {
  writeFileSync(join(folder, value), `${value}\n`);
  return join(folder, value);
}

const file = written('secret');
const env = {
  IRD_NZ_PAGE_ORIGIN: 'https://filing.example.test',
  IRD_NZ_LISTEN: '[::]:8443',
  IRD_NZ_LISTEN_CERT: written('cert'),
  IRD_NZ_LISTEN_KEY: written('key'),
  IRD_NZ_LISTEN_CALLER_CA: written('callers'),
  IRD_NZ_CORE_ADDRESS: 'core:8443',
  IRD_NZ_CORE_CA: written('core-ca'),
  IRD_NZ_CORE_SECRET_FILE: file,
  IRD_NZ_CORE_ISSUER: 'https://core.example.test',
};

test('the listener takes its address, files, core and page origin', () => {
  const { host, port, pageOrigin, identity, callerCa, core, issuer } = listenSettings(env);
  assert.deepEqual([host, port, pageOrigin, issuer], ['::', 8443, env.IRD_NZ_PAGE_ORIGIN, env.IRD_NZ_CORE_ISSUER]);
  assert.deepEqual([identity.cert, identity.key, callerCa, core.ca].map(String), ['cert', 'key', 'callers', 'core-ca']);
  assert.deepEqual([core.address, core.secret()], ['core:8443', 'secret']);
});

test('every setting of the listener is required', () => {
  for (const name of Object.keys(env)) {
    assert.throws(() => listenSettings({ ...env, [name]: undefined }), SettingsError, name);
  }
});

test('the page origin is https with nothing after the host, and the address has a port', () => {
  for (const value of ['http://filing.example.test', 'https://filing.example.test/', 'https://a@example.test', 'filing']) {
    assert.throws(() => listenSettings({ ...env, IRD_NZ_PAGE_ORIGIN: value }), /https origin/, value);
  }
  for (const value of ['8443', 'host:', 'host:70000', '::1:8443']) {
    assert.throws(() => listenSettings({ ...env, IRD_NZ_LISTEN: value }), /address and a port/, value);
  }
});
