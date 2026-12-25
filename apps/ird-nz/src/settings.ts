import type { ClientConfig } from 'pg';
import { connectionSettings, SettingsError, type Env } from '../../../libs/database/src/settings.ts';
import { httpsOrigin, targetSettings } from '../../../libs/platform/src/listen-settings.ts';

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
  return { pageOrigin: httpsOrigin(env, 'IRD_NZ_PAGE_ORIGIN'), ...targetSettings(env, 'IRD_NZ') };
}
