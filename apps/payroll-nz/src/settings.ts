import type { ClientConfig } from 'pg';
import { connectionSettings, readSetting, required, SettingsError, type Env } from '../../../libs/database/src/settings.ts';

export const insecure = 'PAYROLL_NZ_INSECURE_DATABASE_CONNECTION';

export function migratorSettings(env: Env): ClientConfig {
  return connectionSettings(env, 'PAYROLL_NZ_MIGRATOR_DATABASE', insecure);
}

export function serverSettings(env: Env): ClientConfig {
  if (env.PAYROLL_NZ_MIGRATOR_DATABASE) {
    throw new SettingsError('PAYROLL_NZ_MIGRATOR_DATABASE must be set for migrate only');
  }
  return connectionSettings(env, 'PAYROLL_NZ_DATABASE', insecure);
}

export function journalSettings(env: Env) {
  const secretName = 'PAYROLL_NZ_CORE_SECRET_FILE';
  const secret = () => readSetting(env, secretName);
  secret();
  const service = (name: string) => ({
    address: required(env, `${name}_ADDRESS`),
    ca: Buffer.from(readSetting(env, `${name}_CA`)),
  });
  return { core: { ...service('PAYROLL_NZ_CORE'), secret }, accounting: service('PAYROLL_NZ_ACCOUNTING') };
}
