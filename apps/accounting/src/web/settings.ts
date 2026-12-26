import { rateSettings, type RateSettings } from '../fx/settings.ts';
import { tenantIn, type Env } from '../settings.ts';
import { readFileSync } from 'node:fs';
import { readKeys, type Keys } from '../../../../libs/signin/src/seal.ts';
import { SettingsError } from '../../../../libs/database/src/settings.ts';
import * as server from '../../../../libs/signin/src/web/settings.ts';

export type WebSettings = server.ServerSettings & { csvBytes: number; fileQuotaBytes: number; rates: RateSettings; tenant: string | null; authenticatorKeys: Keys | null; assistants: { clientHosts: string[] } | null };

export function authenticatorKeys(env: Env): Keys | null {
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

const host = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

function assistants(env: Env): WebSettings['assistants'] {
  const on = env.ACCOUNTING_ASSISTANTS;
  if (!on || on === 'off') return null;
  if (on !== 'on') throw new SettingsError('ACCOUNTING_ASSISTANTS must be on or off');
  const clientHosts = (env.ACCOUNTING_ASSISTANT_HOSTS || 'claude.ai,chatgpt.com').split(',').map((name) => name.trim());
  if (!clientHosts.every((name) => host.test(name))) {
    throw new SettingsError('ACCOUNTING_ASSISTANT_HOSTS must be host names in lower case, separated by commas');
  }
  if (!env.ACCOUNTING_AUTHENTICATOR_KEY_FILE) {
    throw new SettingsError('ACCOUNTING_ASSISTANTS needs ACCOUNTING_AUTHENTICATOR_KEY_FILE');
  }
  return { clientHosts };
}

export function webSettings(env: Env, now = Date.now()): WebSettings {
  return {
    ...server.webServerSettings(env, 'ACCOUNTING', now),
    authenticatorKeys: authenticatorKeys(env),
    assistants: assistants(env),
    csvBytes: server.count(env, 'ACCOUNTING_WEB_CSV_BYTES', 256 * 1024),
    fileQuotaBytes: server.count(env, 'ACCOUNTING_WEB_FILE_QUOTA_MIB', 2048, 3072) * 1024 * 1024,
    rates: rateSettings(env),
    tenant: env.ACCOUNTING_TENANT_FILE ? tenantIn(env.ACCOUNTING_TENANT_FILE) : null,
  };
}
