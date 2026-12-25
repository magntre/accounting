import { createPrivateKey, X509Certificate } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import type { Server } from 'node:https';
import { isIP } from 'node:net';
import { join, relative, sep } from 'node:path';
import { rateSettings, type RateSettings } from '../fx/settings.ts';
import { addressSetting, SettingsError, tenantIn, type Env } from '../settings.ts';
import { providerSettings, type ProviderSettings, type SessionLimits } from '../../../../libs/signin/src/settings.ts';

export type Certificate = { cert: Buffer; key: Buffer; expires: string };

export type WebSettings = Certificate & {
  reread: (now: number) => Certificate;
  host: string;
  port: number;
  origin: URL;
  root: string;
  index: string;
  jsonBytes: number;
  csvBytes: number;
  requestSeconds: number;
  headersSeconds: number;
  signInPerAddress: number;
  apiPerSession: number;
  providers: ProviderSettings[];
  sessions: SessionLimits;
  rates: RateSettings;
  tenant: string | null;
  warnings: string[];
};

const minute = 60_000;
const day = 86_400_000;

function required(env: Env, name: string): string {
  const value = env[name];
  if (!value) throw new SettingsError(`${name} is not set`);
  return value;
}

function file(env: Env, name: string, path = required(env, name)): Buffer {
  try {
    return readFileSync(path);
  } catch {
    throw new SettingsError(`${name} cannot be read`);
  }
}

function count(env: Env, name: string, fallback: number, most = 999_999_999): number {
  const value = env[name];
  if (!value) return fallback;
  if (!/^[1-9][0-9]{0,8}$/.test(value) || Number(value) > most) {
    throw new SettingsError(`${name} must be a whole number from 1 to ${most}`);
  }
  return Number(value);
}

function origin(env: Env): URL {
  const name = 'ACCOUNTING_WEB_ORIGIN';
  const value = required(env, name);
  const url = URL.parse(value);
  if (url?.protocol !== 'https:' || url.origin !== value) {
    throw new SettingsError(`${name} must be an https origin in lower case, with no path, such as https://books.example`);
  }
  return url;
}

export function expiryWarning(expires: string, now: number): string | undefined {
  const left = Date.parse(expires) - now;
  if (left <= 0) return `warning: ACCOUNTING_WEB_CERT expired on ${expires}`;
  return left < 14 * day ? `warning: ACCOUNTING_WEB_CERT expires on ${expires}` : undefined;
}

export const tlsOptions = ({ cert, key }: Certificate) => ({ cert, key, minVersion: 'TLSv1.3' as const });

export function watchCertificate(
  { cert, key, expires, reread }: Certificate & Pick<WebSettings, 'reread'>,
  now: () => number,
  apply: (renewed: Certificate) => void,
  warn: (warning: string) => void,
): () => void {
  let current = { cert, key, expires };
  let refused = '';
  const reload = setInterval(() => {
    try {
      const next = reread(now());
      if (!next.cert.equals(current.cert) || !next.key.equals(current.key)) {
        apply(next);
        current = next;
      }
      refused = '';
    } catch (error) {
      const reason =
        error instanceof SettingsError
          ? error.message
          : `the new certificate could not be loaded (${(error as NodeJS.ErrnoException).code ?? 'unknown'})`;
      if (reason !== refused) warn(`warning: ${reason}; the certificate in use is kept`);
      refused = reason;
    }
  }, minute);
  const daily = setInterval(() => {
    const warning = expiryWarning(current.expires, now());
    if (warning) warn(warning);
  }, day);
  reload.unref();
  daily.unref();
  return () => {
    clearInterval(reload);
    clearInterval(daily);
  };
}

export function serveRenewals(
  server: Pick<Server, 'setSecureContext'>,
  settings: Certificate & Pick<WebSettings, 'reread'>,
  now: () => number,
  log: (line: string) => void,
): () => void {
  return watchCertificate(
    settings,
    now,
    (renewed) => {
      server.setSecureContext(tlsOptions(renewed));
      log(JSON.stringify({ certificate: 'reloaded', expires: renewed.expires }));
    },
    (warning) => log(JSON.stringify({ warning })),
  );
}

function certificate(env: Env, now: number): { cert: Buffer; key: Buffer; expires: string; warnings: string[] } {
  const cert = file(env, 'ACCOUNTING_WEB_CERT');
  const key = file(env, 'ACCOUNTING_WEB_KEY');
  let leaf: X509Certificate;
  let matches: boolean;
  try {
    leaf = new X509Certificate(cert);
    matches = leaf.checkPrivateKey(createPrivateKey(key));
  } catch {
    throw new SettingsError('ACCOUNTING_WEB_CERT and ACCOUNTING_WEB_KEY must be a certificate and its key in PEM');
  }
  if (!matches) throw new SettingsError('ACCOUNTING_WEB_KEY is not the key of ACCOUNTING_WEB_CERT');
  const from = Date.parse(leaf.validFrom);
  const to = Date.parse(leaf.validTo);
  if (now < from || now >= to) throw new SettingsError('ACCOUNTING_WEB_CERT is expired or not yet valid');
  const warning = expiryWarning(leaf.validTo, now);
  return { cert, key, expires: leaf.validTo, warnings: warning ? [warning] : [] };
}

function covers(cert: Buffer, { hostname }: URL): void {
  const leaf = new X509Certificate(cert);
  const address = hostname.replace(/^\[|\]$/g, '');
  if (!(isIP(address) ? leaf.checkIP(address) : leaf.checkHost(hostname))) {
    throw new SettingsError('ACCOUNTING_WEB_CERT is not for the host of ACCOUNTING_WEB_ORIGIN');
  }
}

function outside(env: Env, name: string, root: string): void {
  const [directory, path] = [realpathSync(root), realpathSync(required(env, name))];
  if (relative(directory, path).split(sep)[0] !== '..') {
    throw new SettingsError(`${name} must not be under ACCOUNTING_WEB_ROOT, which is served to anyone`);
  }
}

function timeouts(env: Env): { requestSeconds: number; headersSeconds: number } {
  const requestSeconds = count(env, 'ACCOUNTING_WEB_REQUEST_SECONDS', 30, 3600);
  const headersSeconds = count(env, 'ACCOUNTING_WEB_HEADERS_SECONDS', Math.min(10, requestSeconds), 3600);
  if (headersSeconds > requestSeconds) {
    throw new SettingsError('ACCOUNTING_WEB_HEADERS_SECONDS must not be more than ACCOUNTING_WEB_REQUEST_SECONDS');
  }
  return { requestSeconds, headersSeconds };
}

function sessionLimits(env: Env): SessionLimits {
  const idleMinutes = count(env, 'ACCOUNTING_SESSION_IDLE_MINUTES', 30, 1440);
  if (idleMinutes < 2) throw new SettingsError('ACCOUNTING_SESSION_IDLE_MINUTES must be at least 2');
  return { idleMinutes, hours: count(env, 'ACCOUNTING_SESSION_HOURS', 12, 168) };
}

function servable(env: Env, now: number, url: URL, root: string): ReturnType<typeof certificate> {
  const read = certificate(env, now);
  covers(read.cert, url);
  outside(env, 'ACCOUNTING_WEB_CERT', root);
  outside(env, 'ACCOUNTING_WEB_KEY', root);
  return read;
}

export function webSettings(env: Env, now = Date.now()): WebSettings {
  const root = required(env, 'ACCOUNTING_WEB_ROOT');
  const read = certificate(env, now);
  const url = origin(env);
  const settings = {
    ...read,
    reread: (at: number) => servable(env, at, url, root),
    ...addressSetting(env, 'ACCOUNTING_WEB_LISTEN'),
    origin: url,
    root,
    index: file(env, 'index.html under ACCOUNTING_WEB_ROOT', join(root, 'index.html')).toString('utf8'),
    jsonBytes: count(env, 'ACCOUNTING_WEB_JSON_BYTES', 16 * 1024),
    csvBytes: count(env, 'ACCOUNTING_WEB_CSV_BYTES', 256 * 1024),
    ...timeouts(env),
    signInPerAddress: count(env, 'ACCOUNTING_WEB_SIGNIN_PER_ADDRESS', 10),
    apiPerSession: count(env, 'ACCOUNTING_WEB_API_PER_SESSION', 300),
    providers: providerSettings(env, 'ACCOUNTING'),
    sessions: sessionLimits(env),
    rates: rateSettings(env),
    tenant: env.ACCOUNTING_TENANT_FILE ? tenantIn(env.ACCOUNTING_TENANT_FILE) : null,
  };
  servable(env, now, url, root);
  if (!settings.providers.length) settings.warnings.push('warning: ACCOUNTING_SIGNIN_PROVIDERS is not set');
  return settings;
}
