import { readFileSync } from 'node:fs';
import { isTenant } from './database/database.ts';
import type { ClientConfig } from 'pg';
import {
  connectionSettings,
  connectionTimeout,
  readSetting,
  required,
  SettingsError,
  type Env,
} from '../../../libs/database/src/settings.ts';

export { connectionTimeout, readSetting, SettingsError, type Env };

export const insecure = 'ACCOUNTING_INSECURE_DATABASE_CONNECTION';

export function databaseSettings(env: Env, name: 'ACCOUNTING_DATABASE' | 'ACCOUNTING_MIGRATOR_DATABASE'): ClientConfig {
  return connectionSettings(env, name, insecure);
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

export function ledgerDelivers(env: Env): boolean {
  const name = 'ACCOUNTING_LEDGER_ACCESS';
  const access = env[name] || 'post';
  if (access !== 'read' && access !== 'post') throw new SettingsError(`${name} must be read or post`);
  return access === 'post';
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

function certificate(env: Env, name: string): Buffer {
  return Buffer.from(readSetting(env, name));
}

export function bankFileBytes(env: Env): number {
  const text = env.ACCOUNTING_BANK_FILE_BYTES || String(1024 * 1024);
  if (!/^[1-9]\d{0,6}$/.test(text)) throw new SettingsError('ACCOUNTING_BANK_FILE_BYTES must be a number of bytes');
  return Number(text);
}

export function tenantIn(file: string): string {
  let tenant: string;
  try {
    tenant = readFileSync(file, 'utf8').trim();
  } catch (cause) {
    throw new SettingsError(`${file} cannot be read`, { cause });
  }
  if (!isTenant(tenant)) throw new SettingsError(`${file} does not hold a tenant id`);
  return tenant;
}
