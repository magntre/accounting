import { parseKeySet, usableKeys, type HeldKeySet, type KeySource } from './key-set.ts';

const REFRESH_MS = 300_000;
const REFRESH_EARLY_MS = 30_000;
const FETCH_TIMEOUT_MS = 10_000;
const FORCED_INTERVAL_MS = 30_000;
const FIRST_RETRY_MS = 2_000;
const LONGEST_RETRY_MS = 30_000;

export type KeyState = 'fetched' | 'fetch failing' | 'set unusable';

export type KeyFetcherOptions = {
  fetchKeys: (signal: AbortSignal) => Promise<string>;
  wallClock: () => number;
  monotonicClock: () => number;
  after: (ms: number, run: () => void) => () => void;
  random: () => number;
  changed: (state: KeyState, error?: Error) => void;
};

export type KeyFetcher = KeySource & { start(): void; stop(): void };

export function createKeyFetcher(options: KeyFetcherOptions): KeyFetcher {
  const { fetchKeys, wallClock, monotonicClock, after, random, changed } = options;
  let held: HeldKeySet | undefined;
  let running: Promise<void> | undefined;
  let state: KeyState | undefined;
  let forcedAt = -Infinity;
  let failures = 0;
  let stopped = false;
  let cancelNext = () => {};
  let abort = () => {};

  function report(next: KeyState, error?: Error): void {
    if (next === state) return;
    state = next;
    try {
      changed(next, error);
    } catch {
      return;
    }
  }

  async function fetchSet(): Promise<void> {
    cancelNext();
    const startedAt = monotonicClock();
    const controller = new AbortController();
    let cancelTimeout = () => {};
    const aborted = new Promise<never>((_, reject) => {
      abort = () => {
        controller.abort();
        reject(new Error('the key fetch was given up'));
      };
      cancelTimeout = after(FETCH_TIMEOUT_MS, abort);
    });
    let delay: number;
    try {
      held = { keys: parseKeySet(await Promise.race([fetchKeys(controller.signal), aborted])), fetchStartedAt: startedAt };
      failures = 0;
      report('fetched');
      delay = REFRESH_MS - random() * REFRESH_EARLY_MS - (monotonicClock() - startedAt);
    } catch (error) {
      if (stopped) return;
      failures += 1;
      report(usableKeys(held, monotonicClock()) ? 'fetch failing' : 'set unusable', error as Error);
      delay = Math.min(LONGEST_RETRY_MS, FIRST_RETRY_MS * 2 ** (failures - 1)) * (0.5 + random() / 2);
    } finally {
      cancelTimeout();
    }
    if (!stopped) cancelNext = after(delay, () => void fetchOnce());
  }

  function fetchOnce(): Promise<void> {
    running ??= fetchSet().finally(() => {
      running = undefined;
    });
    return running;
  }

  async function withinDeadline(work: Promise<void>, deadline: number): Promise<void> {
    if (deadline === Infinity) return work;
    let cancel = () => {};
    const passed = new Promise<void>((resolve) => {
      cancel = after(Math.max(0, deadline - wallClock()), resolve);
    });
    await Promise.race([work, passed]).finally(cancel);
  }

  return {
    held: () => held,
    async refetch(deadline = Infinity) {
      if (stopped) return;
      if (!running) {
        if (monotonicClock() - forcedAt < FORCED_INTERVAL_MS) return;
        forcedAt = monotonicClock();
      }
      await withinDeadline(fetchOnce(), deadline);
    },
    start() {
      if (!stopped) void fetchOnce();
    },
    stop() {
      stopped = true;
      cancelNext();
      abort();
    },
  };
}
