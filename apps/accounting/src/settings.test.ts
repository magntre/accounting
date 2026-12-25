import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';
import { databaseSettings, ledgerSettings, serverSettings, SettingsError, bankFileBytes, addressSetting, listenSettings, ledgerDelivers } from './settings.ts';

const url = 'postgres://accounting_server@database:5432/accounting';
const withPassword = Object.assign(new URL(url), { password: 'secret' }).href;

test('the database is verified unless that is turned off', () => {
  assert.deepEqual(serverSettings({ ACCOUNTING_DATABASE: url }).ssl, {
    host: 'database',
    rejectUnauthorized: true,
    minVersion: 'TLSv1.3',
    ecdhCurve: 'MLKEM1024',
  });
  const insecure = serverSettings({ ACCOUNTING_DATABASE: url, ACCOUNTING_INSECURE_DATABASE_CONNECTION: '1' });
  assert.equal(insecure.ssl, false);
});

test('an address is verified against itself', () => {
  for (const [authority, host] of [['10.0.0.7', '10.0.0.7'], ['[fd00::7]', 'fd00::7']]) {
    const { ssl } = serverSettings({ ACCOUNTING_DATABASE: `postgres://server@${authority}/accounting` });
    assert.equal((ssl as { host: string }).host, host);
  }
});

test('a connection string that could weaken or leak is refused without repeating it', () => {
  const refused = [
    undefined,
    'not a string secret',
    'mysql://secret@db/accounting',
    withPassword,
    `${url}?password=secret`,
    `${url}?sslmode=disable`,
    `${url}?sslrootcert=secret`,
    `${url}?host=secret`,
    'postgres:///accounting',
    'postgres://db/accounting',
    'postgres://server@db',
  ];
  for (const value of refused) {
    assert.throws(
      () => databaseSettings({ ACCOUNTING_DATABASE: value }, 'ACCOUNTING_DATABASE'),
      (error: Error) => error instanceof SettingsError && !error.message.includes('secret'),
      value,
    );
  }
});

test('a password comes from a file, and a file that cannot be read is refused', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'accounting-'));
  t.after(() => rmSync(directory, { recursive: true }));
  const file = join(directory, 'password');
  writeFileSync(file, 'invented\n');
  const env = { ACCOUNTING_DATABASE: url, ACCOUNTING_DATABASE_PASSWORD_FILE: file };
  const client = new pg.Client(serverSettings(env));
  assert.deepEqual(
    [client.host, client.port, client.user, client.database, client.password],
    ['database', 5432, 'accounting_server', 'accounting', 'invented'],
  );
  assert.throws(
    () => serverSettings({ ...env, ACCOUNTING_DATABASE_PASSWORD_FILE: `${file}.missing` }),
    /PASSWORD_FILE cannot be read/,
  );
});

test('the server refuses to start beside the migrator', () => {
  assert.throws(
    () => serverSettings({ ACCOUNTING_DATABASE: url, ACCOUNTING_MIGRATOR_DATABASE: url }),
    SettingsError,
  );
});

test('the core and the ledger need their addresses, authorities and secret', () => {
  const folder = mkdtempSync(join(tmpdir(), 'accounting-'));
  try {
    const file = join(folder, 'value');
    writeFileSync(file, 'value\n');
    const env = {
      ACCOUNTING_CORE_ADDRESS: 'core:443',
      ACCOUNTING_CORE_CA: file,
      ACCOUNTING_CORE_SECRET_FILE: file,
      ACCOUNTING_LEDGER_ADDRESS: 'ledger:443',
      ACCOUNTING_LEDGER_CA: file,
    };
    const { core, ledger } = ledgerSettings(env);
    assert.equal(core.secret(), 'value');
    assert.equal(ledger.ca.toString(), 'value');
    for (const name of Object.keys(env)) {
      assert.throws(() => ledgerSettings({ ...env, [name]: undefined }), new RegExp(`${name} is not set`));
    }
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test('a server told to read the ledger does not deliver to it', () => {
  assert.equal(ledgerDelivers({}), true);
  assert.equal(ledgerDelivers({ ACCOUNTING_LEDGER_ACCESS: 'post' }), true);
  assert.equal(ledgerDelivers({ ACCOUNTING_LEDGER_ACCESS: 'read' }), false);
  assert.throws(() => ledgerDelivers({ ACCOUNTING_LEDGER_ACCESS: 'Read' }), /must be read or post/);
});

test('the feed listener needs every one of its settings', () => {
  const folder = mkdtempSync(join(tmpdir(), 'accounting-'));
  try {
    const file = join(folder, 'value');
    writeFileSync(file, 'value\n');
    const env = {
      ACCOUNTING_LISTEN: '0.0.0.0:8443',
      ACCOUNTING_LISTEN_CERT: file,
      ACCOUNTING_LISTEN_KEY: file,
      ACCOUNTING_LISTEN_CALLER_CA: file,
      ACCOUNTING_CORE_ADDRESS: 'core:443',
      ACCOUNTING_CORE_CA: file,
      ACCOUNTING_CORE_SECRET_FILE: file,
      ACCOUNTING_CORE_ISSUER: 'core',
    };
    assert.equal(listenSettings(env).core.secret(), 'value');
    for (const name of Object.keys(env)) {
      assert.throws(() => listenSettings({ ...env, [name]: undefined }), new RegExp(`${name} is not set`));
    }
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test('the largest statement file is 1 MiB unless set to a number of bytes', () => {
  assert.equal(bankFileBytes({}), 1048576);
  assert.equal(bankFileBytes({ ACCOUNTING_BANK_FILE_BYTES: '4096' }), 4096);
  for (const text of ['0', '0100', '10000000', '1MB']) {
    assert.throws(() => bankFileBytes({ ACCOUNTING_BANK_FILE_BYTES: text }), /number of bytes/);
  }
});

test('a listening address is a host and a port', () => {
  const read = (value: string) => addressSetting({ ADDRESS: value }, 'ADDRESS');
  assert.deepEqual(read('0.0.0.0:8443'), { host: '0.0.0.0', port: 8443 });
  assert.deepEqual(read('[::1]:8443'), { host: '::1', port: 8443 });
  for (const value of ['8443', '0.0.0.0', '0.0.0.0:65536', '::1:8443']) assert.throws(() => read(value), SettingsError);
});
