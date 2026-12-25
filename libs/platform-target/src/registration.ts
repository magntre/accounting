import * as grpc from '@grpc/grpc-js';
import { described, type Log } from './log.ts';
import { enforcedBy, type MethodTable } from './method-table.ts';

const REPEAT_MS = 30_000;
const REPEAT_SPREAD_MS = 5_000;
const FIRST_RETRY_MS = 2_000;
const LONGEST_RETRY_MS = 30_000;
const RETRIED = [grpc.status.UNAVAILABLE, grpc.status.DEADLINE_EXCEEDED, grpc.status.INTERNAL];

type Named = { name: string; methods: string[] };
export type Registration = { target: string; scopes: Named[]; dimensions: Named[] };

export function registrationOf(target: string, table: MethodTable): Registration {
  const scopes = new Map<string, string[]>();
  for (const [path, rules] of Object.entries(table)) {
    for (const scope of rules.scopes) scopes.set(scope, [...(scopes.get(scope) ?? []), path]);
  }
  const named = (entries: Iterable<[string, string[]]>) => [...entries].map(([name, methods]) => ({ name, methods }));
  return { target, scopes: named(scopes), dimensions: named(Object.entries(enforcedBy(table))) };
}

export type RegistrationOptions = {
  register: () => Promise<{ ignored_scopes: string[] }>;
  after: (ms: number, run: () => void) => () => void;
  random: () => number;
  log: Log;
};

export function createRegistration({ register, after, random, log }: RegistrationOptions) {
  let failing = false;
  let failures = 0;
  let ignored = '';
  let stopped = false;
  let cancelNext = () => {};

  async function attempt(): Promise<void> {
    let delay = REPEAT_MS + (random() * 2 - 1) * REPEAT_SPREAD_MS;
    try {
      const { ignored_scopes } = await register();
      if (failing) log('registration recovered', {});
      failing = false;
      failures = 0;
      if (ignored_scopes.join() !== ignored && ignored_scopes.length > 0) log('scopes ignored by the core', { ignored_scopes });
      ignored = ignored_scopes.join();
    } catch (error) {
      if (!failing) log('registration failing', described(error));
      failing = true;
      if (RETRIED.includes((error as grpc.ServiceError).code)) {
        failures += 1;
        delay = Math.min(LONGEST_RETRY_MS, FIRST_RETRY_MS * 2 ** (failures - 1)) * (0.5 + random() / 2);
      }
    }
    if (!stopped) cancelNext = after(delay, () => void attempt());
  }

  return {
    start: () => void attempt(),
    stop() {
      stopped = true;
      cancelNext();
    },
  };
}
