import { refused, type Refused } from '../../../../libs/signin/src/refused.ts';
import type { RunRequest } from './assemble.ts';

export type Earlier = {
  readonly id: string;
  readonly frequency: string;
  readonly from: string;
  readonly to: string;
  readonly replaced: boolean;
  readonly paid: readonly string[];
};

export type Cover = Pick<RunRequest, 'frequency' | 'from' | 'to'> & {
  readonly replaces?: string;
  readonly paid: readonly string[];
};

export function refusedCover({ frequency, from, to, replaces, paid }: Cover, earlier: readonly Earlier[]): Refused | undefined {
  const old = earlier.find(({ id }) => id === replaces);
  if (replaces !== undefined) {
    if (!old) return refused('unknown_run', 'there is no such run');
    if (old.replaced) return refused('not_current', 'this run has been replaced already: look again');
    if (old.frequency !== frequency || old.from !== from || old.to !== to) {
      return refused('other_period', 'a run is replaced by one for the same pay cycle and period');
    }
    if (old.paid.some((employment) => !paid.includes(employment))) {
      return refused('would_drop', 'someone the replaced run pays is not in this one, and a run cannot take a pay back yet');
    }
  }
  if (earlier.some((run) => run.id !== replaces && run.paid.some((employment) => paid.includes(employment)))) {
    return refused('already_paid', 'a run already pays some of these for days in this period: replace that run instead');
  }
  return undefined;
}
