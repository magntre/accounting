import type { Delivered } from './deliver.ts';

export const pause = { idle: 5_000, stuck: 60_000 };

export type Rounds = {
  round: () => Promise<Delivered[]>;
  wait: (milliseconds: number, stopped: AbortSignal) => Promise<unknown>;
  settled: (posting: Delivered) => void;
  warn: (line: string) => void;
};

export async function keepDelivering({ round, wait, settled, warn }: Rounds, stopped: AbortSignal): Promise<void> {
  let told: string | undefined;
  while (!stopped.aborted) {
    let problem: string | undefined;
    try {
      for (const posting of await round()) {
        if (posting.state === 'pending') problem = `${posting.key} stays pending: ${posting.why}`;
        else settled(posting);
      }
    } catch (error) {
      problem = `nothing was sent: ${(error as Error).message}`;
    }
    if (problem && problem !== told) warn(problem);
    told = problem;
    await wait(problem ? pause.stuck : pause.idle, stopped).catch((error) => {
      if (!stopped.aborted) throw error;
    });
  }
}
