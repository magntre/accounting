import type { ClientConfig } from 'pg';
import { connectionSettings, SettingsError, type Env } from '../../../libs/database/src/settings.ts';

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
