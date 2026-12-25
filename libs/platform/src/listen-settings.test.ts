import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { SettingsError } from '../../database/src/settings.ts';
import { httpsOrigin, targetSettings } from './listen-settings.ts';

const folder = mkdtempSync(join(tmpdir(), 'listen-'));
after(() => rmSync(folder, { recursive: true }));
function written(value: string): string {
  writeFileSync(join(folder, value), `${value}\n`);
  return join(folder, value);
}

const file = written('secret');
const both = (env: Record<string, string | undefined>) => ({
  pageOrigin: httpsOrigin(env, 'EXAMPLE_PAGE_ORIGIN'),
  ...targetSettings(env, 'EXAMPLE'),
});
const env = {
  EXAMPLE_PAGE_ORIGIN: 'https://filing.example.test',
  EXAMPLE_LISTEN: '[::]:8443',
  EXAMPLE_LISTEN_CERT: written('cert'),
  EXAMPLE_LISTEN_KEY: written('key'),
  EXAMPLE_LISTEN_CALLER_CA: written('callers'),
  EXAMPLE_CORE_ADDRESS: 'core:8443',
  EXAMPLE_CORE_CA: written('core-ca'),
  EXAMPLE_CORE_SECRET_FILE: file,
  EXAMPLE_CORE_ISSUER: 'https://core.example.test',
};

test('the listener takes its address, files, core and page origin', () => {
  const { host, port, pageOrigin, identity, callerCa, core, issuer } = both(env);
  assert.deepEqual([host, port, pageOrigin, issuer], ['::', 8443, env.EXAMPLE_PAGE_ORIGIN, env.EXAMPLE_CORE_ISSUER]);
  assert.deepEqual([identity.cert, identity.key, callerCa, core.ca].map(String), ['cert', 'key', 'callers', 'core-ca']);
  assert.deepEqual([core.address, core.secret()], ['core:8443', 'secret']);
});

test('every setting of the listener is required', () => {
  for (const name of Object.keys(env)) {
    assert.throws(
      () => both({ ...env, [name]: undefined }),
      (error) => error instanceof SettingsError && error.message.includes(name),
      name,
    );
  }
});

test('the page origin is https with nothing after the host, and the address has a port', () => {
  for (const value of ['http://filing.example.test', 'https://filing.example.test/', 'https://a@example.test', 'filing']) {
    assert.throws(() => both({ ...env, EXAMPLE_PAGE_ORIGIN: value }), /https origin/, value);
  }
  for (const value of ['8443', 'host:', 'host:70000', '::1:8443']) {
    assert.throws(() => both({ ...env, EXAMPLE_LISTEN: value }), /address and a port/, value);
  }
});
