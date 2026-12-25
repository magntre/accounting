import { setTimeout } from 'node:timers/promises';
import { status } from '@grpc/grpc-js';

export type Clock = { wait: (milliseconds: number) => Promise<unknown>; random: () => number };

export const patient: Clock = { wait: (milliseconds) => setTimeout(milliseconds), random: Math.random };

const tries = 3;
const firstWait = 500;

const final: number[] = [
  status.ALREADY_EXISTS,
  status.FAILED_PRECONDITION,
  status.INVALID_ARGUMENT,
  status.NOT_FOUND,
  status.PERMISSION_DENIED,
];

export async function attempt<Result>(call: () => Promise<Result>, { wait, random }: Clock): Promise<Result> {
  for (let tried = 1; ; tried += 1) {
    try {
      return await call();
    } catch (error) {
      if (tried === tries || final.includes((error as { code: number }).code)) throw error;
      await wait(firstWait * 2 ** (tried - 1) * (0.5 + random()));
    }
  }
}
