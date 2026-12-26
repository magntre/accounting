import { createHash } from 'node:crypto';
import type { Clock } from '../../../../libs/signin/src/clock.ts';
import { RateLimit } from '../../../../libs/signin/src/web/limits.ts';

export type Held = { account: string; client: string; connection: string };

const perConnection = 60;
const perClient = 600;
const inAll = 10;
const remembered = 10_000;

export function callLimits(now: Clock, perAddress: number) {
  const connections = new RateLimit(perConnection, now);
  const clients = new RateLimit(perClient, now);
  const addresses = new RateLimit(perAddress, now);
  const everybody = new RateLimit(perAddress * inAll, now);
  const accepted = new Map<string, Held>();

  const stranger = (address: string): number => addresses.take(address) || everybody.take('');
  const caller = ({ account, client, connection }: Held): number =>
    connections.take(connection) || clients.take(`${account.split('.')[0]} ${client}`);

  async function admit<T extends Held>(
    token: string | undefined,
    address: string,
    find: (token: string) => Promise<T | undefined>,
  ): Promise<{ wait: number } | { held: T | undefined }> {
    const key = token && createHash('sha256').update(token).digest('base64');
    const before = key ? accepted.get(key) : undefined;
    const early = before ? caller(before) : stranger(address);
    if (early) return { wait: early };
    const held = token ? await find(token) : undefined;
    if (!key || !held) {
      if (key) accepted.delete(key);
      return { held: undefined };
    }
    if (before) return { held };
    if (accepted.size >= remembered) accepted.delete(accepted.keys().next().value as string);
    accepted.set(key, { account: held.account, client: held.client, connection: held.connection });
    const wait = caller(held);
    return wait ? { wait } : { held };
  }

  return { stranger, admit };
}
