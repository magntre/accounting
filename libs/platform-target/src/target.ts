import type { TargetCore } from './core-client.ts';
import { createKeyFetcher } from './key-fetcher.ts';
import { startListener, type ListenerOptions } from './listener.ts';
import { described } from './log.ts';
import { createRegistration, registrationOf } from './registration.ts';

export type TargetOptions = Omit<ListenerOptions, 'tokens'> & {
  name: string;
  issuer: string;
  core: TargetCore;
  wallClock: () => number;
  monotonicClock: () => number;
  after: (ms: number, run: () => void) => () => void;
  random: () => number;
};

export async function startTarget(options: TargetOptions) {
  const { name, issuer, core, wallClock, monotonicClock, after, random, ...listening } = options;
  const { table, log } = listening;
  const keys = createKeyFetcher({
    fetchKeys: core.fetchKeys,
    wallClock,
    monotonicClock,
    after,
    random,
    changed: (state, error) => log('key set', { state, ...described(error) }),
  });
  const tokens = { issuer, audience: name, keys, wallClock, monotonicClock };
  const listener = await startListener({ ...listening, tokens });
  const request = registrationOf(name, table);
  const registration = createRegistration({ register: () => core.register(request), after, random, log });
  keys.start();
  registration.start();

  return {
    port: listener.port,
    ready: listener.ready,
    refused: listener.refused,
    refusedConnections: listener.refusedConnections,
    async stop(): Promise<void> {
      registration.stop();
      keys.stop();
      await listener.stop();
      core.close();
    },
  };
}
