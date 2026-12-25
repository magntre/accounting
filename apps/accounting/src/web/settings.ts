import { createPrivateKey, X509Certificate } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { isIP } from 'node:net';
import { join, relative, sep } from 'node:path';
import { SettingsError, type Env } from '../settings.ts';
import { providerSettings, type ProviderSettings, type SessionLimits } from '../signin/settings.ts';

export type WebSettings = {
  cert: Buffer;
  key: Buffer;
  expires: string;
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
  warnings: string[];
};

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

function listen(env: Env): { host: string; port: number } {
  const name = 'ACCOUNTING_WEB_LISTEN';
  const match = /^(?:\[([0-9a-fA-F:.]+)\]|([^:[\]]+)):([0-9]{1,5})$/.exec(required(env, name));
  const port = Number(match?.[3]);
  if (!match || port > 65535) throw new SettingsError(`${name} must be an address and a port, such as 0.0.0.0:8443`);
  return { host: match[1] ?? match[2], port };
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

export function watchExpiry(expires: string, now: () => number, warn: (warning: string) => void): () => void {
  const timer = setInterval(() => {
    const warning = expiryWarning(expires, now());
    if (warning) warn(warning);
  }, day);
  timer.unref();
  return () => clearInterval(timer);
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

export function webSettings(env: Env, now = Date.now()): WebSettings {
  const root = required(env, 'ACCOUNTING_WEB_ROOT');
  const settings = {
    ...certificate(env, now),
    ...listen(env),
    origin: origin(env),
    root,
    index: file(env, 'index.html under ACCOUNTING_WEB_ROOT', join(root, 'index.html')).toString('utf8'),
    jsonBytes: count(env, 'ACCOUNTING_WEB_JSON_BYTES', 16 * 1024),
    csvBytes: count(env, 'ACCOUNTING_WEB_CSV_BYTES', 256 * 1024),
    ...timeouts(env),
    signInPerAddress: count(env, 'ACCOUNTING_WEB_SIGNIN_PER_ADDRESS', 10),
    apiPerSession: count(env, 'ACCOUNTING_WEB_API_PER_SESSION', 300),
    providers: providerSettings(env),
    sessions: sessionLimits(env),
  };
  covers(settings.cert, settings.origin);
  outside(env, 'ACCOUNTING_WEB_CERT', root);
  outside(env, 'ACCOUNTING_WEB_KEY', root);
  if (!settings.providers.length) settings.warnings.push('warning: ACCOUNTING_SIGNIN_PROVIDERS is not set');
  return settings;
}
