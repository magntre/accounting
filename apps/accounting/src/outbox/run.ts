import type { Delivered } from './deliver.ts';

export const pause = { idle: 5_000, stuck: 60_000, long: 600_000 };

const patience = 10 * pause.stuck;

export type Rounds = {
  round: () => Promise<Delivered[]>;
  wait: (milliseconds: number, stopped: AbortSignal) => Promise<unknown>;
  settled: (posting: Delivered) => void;
  warn: (line: string) => void;
};

export async function keepDelivering({ round, wait, settled, warn }: Rounds, stopped: AbortSignal): Promise<void> {
  let told: string | undefined;
  let waited = 0;
  while (!stopped.aborted) {
    let problem: string | undefined;
    try {
      for (const posting of await round()) {
        if (posting.state === 'pending') problem = `${posting.key} stays pending: ${posting.why}`;
        else {
          settled(posting);
          waited = 0;
        }
      }
    } catch (error) {
      problem = `nothing was sent: ${(error as Error).message}`;
    }
    if (problem && problem !== told) warn(problem);
    told = problem;
    const next = !problem ? pause.idle : waited < patience ? pause.stuck : pause.long;
    waited = problem ? waited + next : 0;
    await wait(next, stopped).catch((error) => {
      if (!stopped.aborted) throw error;
    });
  }
}
