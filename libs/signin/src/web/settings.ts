import { createPrivateKey, X509Certificate } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { isIP } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import type { Server } from 'node:https';
import { required, SettingsError, type Env } from '../../../database/src/settings.ts';
import { providerSettings, type ProviderSettings, type SessionLimits } from '../settings.ts';
import { proxySettings, type Proxies } from './client.ts';

export type Certificate = { cert: Buffer; key: Buffer; expires: string };

export type ServerSettings = Certificate & {
  reread: (now: number) => Certificate;
  host: string;
  port: number;
  origin: URL;
  root: string;
  index: string;
  jsonBytes: number;
  requestSeconds: number;
  headersSeconds: number;
  signInPerAddress: number;
  apiPerSession: number;
  apiPerAddress: number;
  connections: number;
  connectionsPerAddress: number;
  proxies: Proxies | undefined;
  providers: ProviderSettings[];
  sessions: SessionLimits;
  warnings: string[];
};

const minute = 60_000;
const day = 86_400_000;

export function addressSetting(env: Env, name: string): { host: string; port: number } {
  const match = /^(?:\[([0-9a-fA-F:.]+)\]|([^:[\]]+)):([0-9]{1,5})$/.exec(required(env, name));
  const port = Number(match?.[3]);
  if (!match || port > 65535) throw new SettingsError(`${name} must be an address and a port, such as 0.0.0.0:8443`);
  return { host: match[1] ?? match[2]!, port };
}

function file(env: Env, name: string, path = required(env, name)): Buffer {
  try {
    return readFileSync(path);
  } catch {
    throw new SettingsError(`${name} cannot be read`);
  }
}

export function count(env: Env, name: string, fallback: number, most = 999_999_999): number {
  const value = env[name];
  if (!value) return fallback;
  if (!/^[1-9][0-9]{0,8}$/.test(value) || Number(value) > most) {
    throw new SettingsError(`${name} must be a whole number from 1 to ${most}`);
  }
  return Number(value);
}

function origin(env: Env, app: string): URL {
  const name = `${app}_WEB_ORIGIN`;
  const value = required(env, name);
  const url = URL.parse(value);
  if (url?.protocol !== 'https:' || url.origin !== value) {
    throw new SettingsError(`${name} must be an https origin in lower case, with no path, such as https://app.example`);
  }
  return url;
}

export function expiryWarning(app: string, expires: string, now: number): string | undefined {
  const left = Date.parse(expires) - now;
  if (left <= 0) return `warning: ${app}_WEB_CERT expired on ${expires}`;
  return left < 14 * day ? `warning: ${app}_WEB_CERT expires on ${expires}` : undefined;
}

export const tlsOptions = ({ cert, key }: Certificate) => ({ cert, key, minVersion: 'TLSv1.3' as const });

export function watchCertificate(
  app: string,
  { cert, key, expires, reread }: Certificate & Pick<ServerSettings, 'reread'>,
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
    const warning = expiryWarning(app, current.expires, now());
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
  app: string,
  server: Pick<Server, 'setSecureContext'>,
  settings: Certificate & Pick<ServerSettings, 'reread'>,
  now: () => number,
  log: (line: string) => void,
): () => void {
  return watchCertificate(
    app,
    settings,
    now,
    (renewed) => {
      server.setSecureContext(tlsOptions(renewed));
      log(JSON.stringify({ certificate: 'reloaded', expires: renewed.expires }));
    },
    (warning) => log(JSON.stringify({ warning })),
  );
}

function certificate(env: Env, app: string, now: number): { cert: Buffer; key: Buffer; expires: string; warnings: string[] } {
  const cert = file(env, `${app}_WEB_CERT`);
  const key = file(env, `${app}_WEB_KEY`);
  let leaf: X509Certificate;
  let matches: boolean;
  try {
    leaf = new X509Certificate(cert);
    matches = leaf.checkPrivateKey(createPrivateKey(key));
  } catch {
    throw new SettingsError(`${app}_WEB_CERT and ${app}_WEB_KEY must be a certificate and its key in PEM`);
  }
  if (!matches) throw new SettingsError(`${app}_WEB_KEY is not the key of ${app}_WEB_CERT`);
  const from = Date.parse(leaf.validFrom);
  const to = Date.parse(leaf.validTo);
  if (now < from || now >= to) throw new SettingsError(`${app}_WEB_CERT is expired or not yet valid`);
  const warning = expiryWarning(app, leaf.validTo, now);
  return { cert, key, expires: leaf.validTo, warnings: warning ? [warning] : [] };
}

function covers(app: string, cert: Buffer, { hostname }: URL): void {
  const leaf = new X509Certificate(cert);
  const address = hostname.replace(/^\[|\]$/g, '');
  if (!(isIP(address) ? leaf.checkIP(address) : leaf.checkHost(hostname))) {
    throw new SettingsError(`${app}_WEB_CERT is not for the host of ${app}_WEB_ORIGIN`);
  }
}

function within(directory: string, path: string): boolean {
  return realpathSync(path) === directory || (dirname(path) !== path && within(directory, dirname(path)));
}

export type RenderedSettings = Omit<ServerSettings, 'root' | 'index'>;

export function outside(env: Env, app: string, name: string, root: string): void {
  const [directory, path] = [realpathSync(root), required(env, name)];
  if ([resolve(path), realpathSync(path)].some((location) => within(directory, location))) {
    throw new SettingsError(`${name} must not be under ${app}_WEB_ROOT, which is served to anyone`);
  }
}

function timeouts(env: Env, app: string): { requestSeconds: number; headersSeconds: number } {
  const requestSeconds = count(env, `${app}_WEB_REQUEST_SECONDS`, 30, 3600);
  const headersSeconds = count(env, `${app}_WEB_HEADERS_SECONDS`, Math.min(10, requestSeconds), 3600);
  if (headersSeconds > requestSeconds) {
    throw new SettingsError(`${app}_WEB_HEADERS_SECONDS must not be more than ${app}_WEB_REQUEST_SECONDS`);
  }
  return { requestSeconds, headersSeconds };
}

function sessionLimits(env: Env, app: string): SessionLimits {
  const idleMinutes = count(env, `${app}_SESSION_IDLE_MINUTES`, 30, 1440);
  if (idleMinutes < 2) throw new SettingsError(`${app}_SESSION_IDLE_MINUTES must be at least 2`);
  return { idleMinutes, hours: count(env, `${app}_SESSION_HOURS`, 12, 168) };
}

function servable(env: Env, app: string, now: number, url: URL, root?: string): ReturnType<typeof certificate> {
  const read = certificate(env, app, now);
  covers(app, read.cert, url);
  if (root !== undefined) {
    outside(env, app, `${app}_WEB_CERT`, root);
    outside(env, app, `${app}_WEB_KEY`, root);
  }
  return read;
}

export function webServerSettings(env: Env, app: string, now: number): ServerSettings {
  const root = required(env, `${app}_WEB_ROOT`);
  const index = () => file(env, `index.html under ${app}_WEB_ROOT`, join(root, 'index.html')).toString('utf8');
  return hostedSettings(env, app, now, () => ({ root, index: index() }), root);
}

export function renderedSettings(env: Env, app: string, now: number): RenderedSettings {
  return hostedSettings(env, app, now, () => ({}));
}

function hostedSettings<Interface>(env: Env, app: string, now: number, served: () => Interface, root?: string): RenderedSettings & Interface {
  const read = certificate(env, app, now);
  const url = origin(env, app);
  const settings = {
    ...read,
    reread: (at: number) => servable(env, app, at, url, root),
    ...addressSetting(env, `${app}_WEB_LISTEN`),
    origin: url,
    ...served(),
    jsonBytes: count(env, `${app}_WEB_JSON_BYTES`, 16 * 1024),
    ...timeouts(env, app),
    signInPerAddress: count(env, `${app}_WEB_SIGNIN_PER_ADDRESS`, 10),
    apiPerSession: count(env, `${app}_WEB_API_PER_SESSION`, 300),
    apiPerAddress: count(env, `${app}_WEB_API_PER_ADDRESS`, 1200),
    connections: count(env, `${app}_WEB_CONNECTIONS`, 1000),
    connectionsPerAddress: count(env, `${app}_WEB_CONNECTIONS_PER_ADDRESS`, 200),
    proxies: proxySettings(env, app),
    providers: providerSettings(env, app),
    sessions: sessionLimits(env, app),
  };
  servable(env, app, now, url, root);
  if (!settings.providers.length) settings.warnings.push(`warning: ${app}_SIGNIN_PROVIDERS is not set`);
  return settings;
}
