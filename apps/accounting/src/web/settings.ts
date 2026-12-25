import { rateSettings, type RateSettings } from '../fx/settings.ts';
import { tenantIn, type Env } from '../settings.ts';
import * as server from '../../../../libs/signin/src/web/settings.ts';

export type WebSettings = server.ServerSettings & { csvBytes: number; rates: RateSettings; tenant: string | null };

export function webSettings(env: Env, now = Date.now()): WebSettings {
  return {
    ...server.webServerSettings(env, 'ACCOUNTING', now),
    csvBytes: server.count(env, 'ACCOUNTING_WEB_CSV_BYTES', 256 * 1024),
    rates: rateSettings(env),
    tenant: env.ACCOUNTING_TENANT_FILE ? tenantIn(env.ACCOUNTING_TENANT_FILE) : null,
  };
}
