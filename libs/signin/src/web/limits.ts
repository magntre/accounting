import { isIPv6 } from 'node:net';

import type { Clock } from '../clock.ts';

export class RateLimit {
  #each: number;
  #now: Clock;
  #most: number;
  #window = 0;
  #seen = new Map<string, number>();

  constructor(each: number, now: Clock, most = 10_000) {
    this.#each = each;
    this.#now = now;
    this.#most = most;
  }

  take(key: string): number {
    const now = this.#now();
    const window = Math.floor(now / 60_000);
    if (window !== this.#window) {
      this.#window = window;
      this.#seen.clear();
    }
    const mine = this.#seen.get(key) ?? 0;
    if (mine >= this.#each) return Math.ceil(((window + 1) * 60_000 - now) / 1000);
    if (mine === 0 && this.#seen.size >= this.#most) this.#seen.delete(this.#seen.keys().next().value as string);
    this.#seen.set(key, mine + 1);
    return 0;
  }
}

export const busy = Symbol('busy');

export function gate(most: number, waiting: number, patience: number) {
  let running = 0;
  const queue: (() => void)[] = [];
  const left = () => {
    const next = queue.shift();
    if (next) next();
    else running--;
  };
  const turn = () =>
    new Promise<boolean>((resolve) => {
      if (running < most) {
        running++;
        return resolve(true);
      }
      if (queue.length >= waiting) return resolve(false);
      const go = () => {
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(() => {
        queue.splice(queue.indexOf(go), 1);
        resolve(false);
      }, patience);
      queue.push(go);
    });
  return async <T>(work: () => Promise<T>): Promise<T | typeof busy> =>
    (await turn()) ? (async () => work())().finally(left) : busy;
}

export type Gate = ReturnType<typeof gate>;

export function shared<T>(run: () => Promise<T>, deadline: number): () => Promise<T> {
  let running: Promise<T> | undefined;
  const bounded = () =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('no answer in time')), deadline);
      run()
        .then(resolve, reject)
        .finally(() => clearTimeout(timer));
    });
  return () => (running ??= bounded().finally(() => (running = undefined)));
}

export function addressKey(address: string): string {
  const mapped = /^::ffff:([0-9.]+)$/i.exec(address);
  if (mapped) return mapped[1]!;
  const plain = address.split('%')[0]!;
  if (!isIPv6(plain)) return plain;
  const [head, tail] = plain.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const gap = tail === undefined ? 0 : 8 - left.length - right.length;
  const groups = [...left, ...Array<string>(gap).fill('0'), ...right];
  return `${groups
    .slice(0, 4)
    .map((group) => parseInt(group, 16).toString(16))
    .join(':')}::/64`;
}
