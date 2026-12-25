import type { ClientConfig } from 'pg';
import { connectionSettings, readSetting, required, SettingsError, type Env } from '../../../libs/database/src/settings.ts';

export const insecure = 'IRD_NZ_INSECURE_DATABASE_CONNECTION';

export function migratorSettings(env: Env): ClientConfig {
  return connectionSettings(env, 'IRD_NZ_MIGRATOR_DATABASE', insecure);
}

export function serverSettings(env: Env): ClientConfig {
  if (env.IRD_NZ_MIGRATOR_DATABASE) {
    throw new SettingsError('IRD_NZ_MIGRATOR_DATABASE must be set for migrate only');
  }
  return connectionSettings(env, 'IRD_NZ_DATABASE', insecure);
}

export function listenSettings(env: Env) {
  const secretName = 'IRD_NZ_CORE_SECRET_FILE';
  const secret = () => readSetting(env, secretName);
  secret();
  return {
    pageOrigin: origin(env, 'IRD_NZ_PAGE_ORIGIN'),
    ...address(env, 'IRD_NZ_LISTEN'),
    identity: { cert: file(env, 'IRD_NZ_LISTEN_CERT'), key: file(env, 'IRD_NZ_LISTEN_KEY') },
    callerCa: file(env, 'IRD_NZ_LISTEN_CALLER_CA'),
    core: { address: required(env, 'IRD_NZ_CORE_ADDRESS'), ca: file(env, 'IRD_NZ_CORE_CA'), secret },
    issuer: required(env, 'IRD_NZ_CORE_ISSUER'),
  };
}

function file(env: Env, name: string): Buffer {
  return Buffer.from(readSetting(env, name));
}

function address(env: Env, name: string): { host: string; port: number } {
  const match = /^(?:\[([0-9a-fA-F:.]+)\]|([^:[\]]+)):([0-9]{1,5})$/.exec(required(env, name));
  const port = Number(match?.[3]);
  if (!match || port > 65535) throw new SettingsError(`${name} must be an address and a port, such as 0.0.0.0:8443`);
  return { host: (match[1] ?? match[2])!, port };
}

function origin(env: Env, name: string): string {
  const value = required(env, name);
  const url = URL.parse(value);
  if (url?.protocol !== 'https:' || url.origin !== value) {
    throw new SettingsError(`${name} must be an https origin, such as https://filing.example.com`);
  }
  return value;
}
