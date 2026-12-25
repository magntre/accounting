import type { ClientConfig } from 'pg';
import { connectionSettings, SettingsError, type Env } from '../../../libs/database/src/settings.ts';
import { httpsOrigin, targetSettings } from '../../../libs/platform/src/listen-settings.ts';

export const insecure = 'PAYMENTS_INSECURE_DATABASE_CONNECTION';

export function migratorSettings(env: Env): ClientConfig {
  return connectionSettings(env, 'PAYMENTS_MIGRATOR_DATABASE', insecure);
}

export function serverSettings(env: Env): ClientConfig {
  if (env.PAYMENTS_MIGRATOR_DATABASE) {
    throw new SettingsError('PAYMENTS_MIGRATOR_DATABASE must be set for migrate only');
  }
  return connectionSettings(env, 'PAYMENTS_DATABASE', insecure);
}

export function listenSettings(env: Env) {
  return { pageOrigin: httpsOrigin(env, 'PAYMENTS_PAGE_ORIGIN'), ...targetSettings(env, 'PAYMENTS') };
}
