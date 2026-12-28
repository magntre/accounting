import { reportLine } from './report.ts';
import type { Sent } from './send.ts';

export const pause = 60_000;

export type Rounds = {
  round: () => Promise<Sent[]>;
  wait: (milliseconds: number, stopped: AbortSignal) => Promise<unknown>;
  say: (line: string) => void;
  warn: (line: string) => void;
};

export async function keepSending({ round, wait, say, warn }: Rounds, stopped: AbortSignal): Promise<void> {
  const told = new Map<string, string>();
  let problem: string | undefined;
  while (!stopped.aborted) {
    try {
      for (const sent of await round()) {
        const line = reportLine(sent);
        if (told.get(sent.run) !== line) say(line);
        told.set(sent.run, line);
      }
      problem = undefined;
    } catch (error) {
      const found = `nothing was sent: ${(error as Error).message}`;
      if (found !== problem) warn(found);
      problem = found;
    }
    await wait(pause, stopped).catch((error) => {
      if (!stopped.aborted) throw error;
    });
  }
}
