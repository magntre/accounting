import { rateSettings, type RateSettings } from '../fx/settings.ts';
import { tenantIn, type Env } from '../settings.ts';
import { readFileSync } from 'node:fs';
import { readKeys, type Keys } from '../../../../libs/signin/src/seal.ts';
import { SettingsError } from '../../../../libs/database/src/settings.ts';
import * as server from '../../../../libs/signin/src/web/settings.ts';

export type WebSettings = server.ServerSettings & { csvBytes: number; rates: RateSettings; tenant: string | null; authenticatorKeys: Keys | null };

function keys(env: Env): Keys | null {
  const name = 'ACCOUNTING_AUTHENTICATOR_KEY_FILE';
  const path = env[name];
  if (!path) return null;
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    throw new SettingsError(`${name} cannot be read`);
  }
  if (env.ACCOUNTING_WEB_ROOT) server.outside(env, 'ACCOUNTING', name, env.ACCOUNTING_WEB_ROOT);
  return readKeys(text);
}

export function webSettings(env: Env, now = Date.now()): WebSettings {
  return {
    ...server.webServerSettings(env, 'ACCOUNTING', now),
    authenticatorKeys: keys(env),
    csvBytes: server.count(env, 'ACCOUNTING_WEB_CSV_BYTES', 256 * 1024),
    rates: rateSettings(env),
    tenant: env.ACCOUNTING_TENANT_FILE ? tenantIn(env.ACCOUNTING_TENANT_FILE) : null,
  };
}
