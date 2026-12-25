import { readFileSync } from 'node:fs';
import type { ClientConfig } from 'pg';

export class SettingsError extends Error {}

export type Env = Record<string, string | undefined>;

export const connectionTimeout = 10_000;

export function connectionSettings(env: Env, name: string, insecure: string): ClientConfig {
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

export function required(env: Env, name: string): string {
  const value = env[name];
  if (!value) throw new SettingsError(`${name} is not set`);
  return value;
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
