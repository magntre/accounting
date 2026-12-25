import type { IncomingMessage } from 'node:http';
import { BlockList, isIP } from 'node:net';
import { SettingsError, type Env } from '../../../database/src/settings.ts';
import { addressKey } from './limits.ts';

export type Proxies = { trusted: BlockList; header: string };

const family = (address: string) => (isIP(address) === 6 ? 'ipv6' : 'ipv4');

export function fromProxy(address: string, proxies: Proxies | undefined): boolean {
  return !!proxies && isIP(address) > 0 && proxies.trusted.check(address, family(address));
}

export function clientAddress({ socket, headers }: Pick<IncomingMessage, 'socket' | 'headers'>, proxies: Proxies | undefined): string {
  const peer = socket.remoteAddress ?? '';
  if (!proxies || !fromProxy(peer, proxies)) return addressKey(peer);
  const given = String(headers[proxies.header] ?? '');
  const named = given.slice(given.lastIndexOf(',') + 1).trim();
  return addressKey(isIP(named) ? named : peer);
}

export function proxySettings(env: Env, app: string): Proxies | undefined {
  const [list, header] = [`${app}_WEB_TRUSTED_PROXIES`, `${app}_WEB_CLIENT_HEADER`];
  if (!env[list] && !env[header]) return undefined;
  if (!env[list] || !env[header]) throw new SettingsError(`${list} and ${header} are set together or not at all`);
  if (!/^[A-Za-z0-9-]{1,64}$/.test(env[header]) || /^(set-cookie|cookie|host)$/i.test(env[header])) {
    throw new SettingsError(`${header} must be the name of one header, such as X-Forwarded-For`);
  }
  const trusted = new BlockList();
  for (const entry of env[list].split(',')) {
    const [address = '', prefix, ...rest] = entry.trim().split('/');
    const bits = isIP(address) === 6 ? 128 : 32;
    if (!isIP(address) || rest.length || (prefix !== undefined && (!/^[1-9][0-9]{0,2}$/.test(prefix) || Number(prefix) > bits))) {
      throw new SettingsError(`${list} must be addresses or ranges with commas between, such as 172.20.0.1 or 10.0.0.0/8`);
    }
    trusted.addSubnet(address, prefix === undefined ? bits : Number(prefix), family(address));
  }
  return { trusted, header: env[header].toLowerCase() };
}
