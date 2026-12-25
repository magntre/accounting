import type { Answer, Posting } from './posting.ts';

export type Run = {
  readonly id: string;
  readonly replaces?: string;
  readonly approved: boolean;
  readonly posting?: Posting;
  readonly answer?: Answer;
};

export type Due = { readonly run: string; readonly posting?: Posting; readonly replaces?: string };

const final = (answer?: Answer) => answer?.state === 'BOOKED' || answer?.state === 'REFUSED';

const standing = ({ posting, answer }: Run) =>
  posting !== undefined && answer !== undefined && answer.state !== 'REFUSED' && answer.state !== 'NOT_SAVED';

export function dueRuns(runs: readonly Run[]): Due[] {
  const byId = new Map(runs.map((run) => [run.id, run]));
  const ancestors = (run: Run): Run[] => {
    const earlier = run.replaces === undefined ? undefined : byId.get(run.replaces);
    return earlier ? [earlier, ...ancestors(earlier)] : [];
  };
  const superseded = new Set(runs.filter((run) => run.approved).flatMap((run) => ancestors(run).map(({ id }) => id)));

  return [...runs]
    .sort((a, b) => ancestors(a).length - ancestors(b).length)
    .flatMap((run): Due[] => {
      if (run.posting) {
        const dropped = run.answer?.state === 'NOT_SAVED' && superseded.has(run.id);
        return final(run.answer) || dropped ? [] : [{ run: run.id, posting: run.posting }];
      }
      const chain = ancestors(run);
      const unanswered = chain.some((one) => one.posting && !one.answer);
      if (!run.approved || superseded.has(run.id) || unanswered) return [];
      const replaces = chain.find(standing)?.id;
      return [{ run: run.id, ...(replaces !== undefined && { replaces }) }];
    });
}
