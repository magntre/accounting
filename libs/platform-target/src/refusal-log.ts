import type { Log } from './log.ts';
import type { Reason, Refusal } from './refusal.ts';

const INTERVAL_MS = 1000;

function limiter<Key extends string>(monotonicClock: () => number) {
  const seen = new Map<Key, { total: number; omitted: number; loggedAt: number }>();
  return {
    admit(key: Key): number | undefined {
      const state = seen.get(key) ?? { total: 0, omitted: 0, loggedAt: -Infinity };
      seen.set(key, state);
      state.total += 1;
      if (monotonicClock() - state.loggedAt < INTERVAL_MS) {
        state.omitted += 1;
        return undefined;
      }
      const { omitted } = state;
      state.omitted = 0;
      state.loggedAt = monotonicClock();
      return omitted;
    },
    counts: (): Partial<Record<Key, number>> =>
      Object.fromEntries([...seen].map(([key, { total }]) => [key, total])) as Partial<Record<Key, number>>,
  };
}

export function createRefusalLog(monotonicClock: () => number, log: Log) {
  const calls = limiter<Reason>(monotonicClock);
  const connections = limiter<string>(monotonicClock);
  return {
    record(method: string, { reason, logged }: Refusal): void {
      const omitted = calls.admit(reason);
      if (omitted === undefined) return;
      const { sub, jti, iat, exp, dimensions } = logged;
      log('call refused', { reason, method, sub, jti, iat: iat?.toString(), exp: exp?.toString(), dimensions, omitted });
    },
    recordConnection(why: string): void {
      const omitted = connections.admit(why);
      if (omitted !== undefined) log('connection refused', { why, omitted });
    },
    counts: calls.counts,
    connectionCounts: connections.counts,
  };
}
