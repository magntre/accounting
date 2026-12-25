import { readFileSync } from 'node:fs';
import type { ClientConfig } from 'pg';

export class SettingsError extends Error {}

export type Env = Record<string, string | undefined>;

export const connectionTimeout = 10_000;
export const insecure = 'ACCOUNTING_INSECURE_DATABASE_CONNECTION';

export function databaseSettings(env: Env, name: 'ACCOUNTING_DATABASE' | 'ACCOUNTING_MIGRATOR_DATABASE'): ClientConfig {
  const value = env[name];
  if (!value) throw new SettingsError(`${name} is not set`);
  const url = URL.parse(value);
  if (!url || !['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new SettingsError(`${name} must be a postgres:// connection string`);
  }
  if (url.password) throw new SettingsError(`${name} must not hold a password: use ${name}_PASSWORD_FILE`);
  if (url.search) {
    throw new SettingsError(`${name} takes no options: TLS is always verified unless ${insecure}=1`);
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const database = url.pathname.slice(1);
  if (!url.username || !host || !database) {
    throw new SettingsError(`${name} must name a role, a server and a database`);
  }
  return {
    host,
    port: Number(url.port || 5432),
    user: decodeURIComponent(url.username),
    database: decodeURIComponent(database),
    ...password(env, `${name}_PASSWORD_FILE`),
    ssl: env[insecure] === '1' ? false : { host, rejectUnauthorized: true, minVersion: 'TLSv1.3', ecdhCurve: 'MLKEM1024' },
  };
}

function password(env: Env, name: string): Pick<ClientConfig, 'password'> {
  return env[name] ? { password: readSetting(env, name) } : {};
}

export function serverSettings(env: Env): ClientConfig {
  if (env.ACCOUNTING_MIGRATOR_DATABASE) {
    throw new SettingsError('ACCOUNTING_MIGRATOR_DATABASE must be set for migrate only');
  }
  return databaseSettings(env, 'ACCOUNTING_DATABASE');
}

export type LedgerSettings = {
  core: { address: string; ca: Buffer; secret: () => string };
  ledger: { address: string; ca: Buffer };
};

export function ledgerSettings(env: Env): LedgerSettings {
  const secretName = 'ACCOUNTING_CORE_SECRET_FILE';
  const secret = () => readSetting(env, secretName);
  secret();
  return {
    core: { address: required(env, 'ACCOUNTING_CORE_ADDRESS'), ca: certificate(env, 'ACCOUNTING_CORE_CA'), secret },
    ledger: { address: required(env, 'ACCOUNTING_LEDGER_ADDRESS'), ca: certificate(env, 'ACCOUNTING_LEDGER_CA') },
  };
}

export function addressSetting(env: Env, name: string): { host: string; port: number } {
  const match = /^(?:\[([0-9a-fA-F:.]+)\]|([^:[\]]+)):([0-9]{1,5})$/.exec(required(env, name));
  const port = Number(match?.[3]);
  if (!match || port > 65535) throw new SettingsError(`${name} must be an address and a port, such as 0.0.0.0:8443`);
  return { host: match[1] ?? match[2], port };
}

export function listenSettings(env: Env) {
  const secretName = 'ACCOUNTING_CORE_SECRET_FILE';
  const secret = () => readSetting(env, secretName);
  secret();
  return {
    ...addressSetting(env, 'ACCOUNTING_LISTEN'),
    identity: { cert: certificate(env, 'ACCOUNTING_LISTEN_CERT'), key: certificate(env, 'ACCOUNTING_LISTEN_KEY') },
    callerCa: certificate(env, 'ACCOUNTING_LISTEN_CALLER_CA'),
    core: { address: required(env, 'ACCOUNTING_CORE_ADDRESS'), ca: certificate(env, 'ACCOUNTING_CORE_CA'), secret },
    issuer: required(env, 'ACCOUNTING_CORE_ISSUER'),
  };
}

function required(env: Env, name: string): string {
  const value = env[name];
  if (!value) throw new SettingsError(`${name} is not set`);
  return value;
}

function certificate(env: Env, name: string): Buffer {
  return Buffer.from(readSetting(env, name));
}

export function readSetting(env: Env, name: string): string {
  const file = required(env, name);
  let text: string;
  try {
    text = readFileSync(file, 'utf8').replace(/\r?\n$/, '');
  } catch {
    throw new SettingsError(`${name} cannot be read`);
  }
  if (!text) throw new SettingsError(`${name} is empty`);
  return text;
}

export function bankFileBytes(env: Env): number {
  const text = env.ACCOUNTING_BANK_FILE_BYTES || String(1024 * 1024);
  if (!/^[1-9]\d{0,6}$/.test(text)) throw new SettingsError('ACCOUNTING_BANK_FILE_BYTES must be a number of bytes');
  return Number(text);
}
