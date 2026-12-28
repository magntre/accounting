import type { Answer, Posting } from './posting.ts';

export type Run = {
  readonly id: string;
  readonly replaces?: string;
  readonly approved: boolean;
  readonly nothingToBook?: boolean;
  readonly posting?: Posting;
  readonly answer?: Answer;
  readonly answeredOn?: string;
};

export type Due = { readonly run: string; readonly posting?: Posting; readonly replaces?: string };

const final = (answer?: Answer) => answer?.state === 'BOOKED' || answer?.state === 'REFUSED';

const clashed = (answer?: Answer) => answer?.state === 'NOT_SAVED' && answer.reason === 'ID_IN_USE';

const standing = ({ posting, answer }: Run) =>
  posting !== undefined && answer !== undefined && answer.state !== 'REFUSED' && answer.state !== 'NOT_SAVED';

function history(runs: readonly Run[]) {
  const byId = new Map(runs.map((run) => [run.id, run]));
  const ancestors = (run: Run): Run[] => {
    const earlier = run.replaces === undefined ? undefined : byId.get(run.replaces);
    return earlier ? [earlier, ...ancestors(earlier)] : [];
  };
  const behind = (later: readonly Run[]) => new Set(later.flatMap((run) => ancestors(run).map(({ id }) => id)));
  const superseded = behind(runs.filter((run) => run.approved));
  const overtaken = behind(runs.filter((run) => run.posting));
  return { ancestors, superseded, overtaken };
}

const earliestFirst = (runs: readonly Run[], ancestors: (run: Run) => Run[]) =>
  [...runs].sort((a, b) => ancestors(a).length - ancestors(b).length);

export type Again = { readonly run: string; readonly posting: Posting; readonly booked: boolean };

export function againSince(runs: readonly Run[], since: string): Again[] {
  const byPosting = new Map(runs.flatMap((run) => (run.posting ? [[run.posting.id, run] as const] : [])));
  const { ancestors } = history(runs);
  const wanted = new Set(runs.filter(({ answer, answeredOn }) => answer?.state === 'BOOKED' && answeredOn! >= since));
  for (const run of wanted) {
    const replaced = byPosting.get(run.posting!.replaces ?? '');
    if (replaced && replaced.answer?.state !== 'BOOKED') wanted.add(replaced);
  }
  return earliestFirst([...wanted], ancestors).map(({ id, posting, answer }) => ({
    run: id,
    posting: posting!,
    booked: answer?.state === 'BOOKED',
  }));
}

export async function inTurn(
  again: readonly Again[],
  post: (posting: Posting) => Promise<Answer>,
  tell: (one: Again, answer: Answer) => void,
) {
  const unbooked = new Set<string>();
  for (const one of again) {
    const { id, replaces } = one.posting;
    const held = replaces !== undefined && unbooked.has(replaces);
    const answer: Answer = held ? { state: 'NOT_SAVED', reason: 'REPLACED_NOT_BOOKED' } : await post(one.posting);
    if (held || (one.booked && answer.state !== 'BOOKED')) unbooked.add(id);
    tell(one, answer);
  }
}

export function refusedRuns(runs: readonly Run[]) {
  const { superseded } = history(runs);
  return runs.flatMap(({ id, posting, answer }) =>
    posting && answer?.state === 'REFUSED' && !superseded.has(id)
      ? [{ run: id, ...(posting.id !== id && { id: posting.id }), payDate: posting.pay_date, answer }]
      : [],
  );
}

export function dueRuns(runs: readonly Run[]): Due[] {
  const { ancestors, superseded, overtaken } = history(runs);

  return earliestFirst(runs, ancestors).flatMap((run): Due[] => {
      if (run.posting) {
        const { state, reason } = run.answer ?? {};
        const replaced = superseded.has(run.id) && !clashed(run.answer);
        const dropped = state === 'NOT_SAVED' && (reason === 'BEFORE_OPENING' || replaced);
        return final(run.answer) || dropped ? [] : [{ run: run.id, posting: run.posting }];
      }
      const chain = ancestors(run);
      const unanswered = chain.some((one) => one.posting && !one.answer);
      const waiting = clashed(chain.find((one) => one.posting)?.answer);
      if (!run.approved || overtaken.has(run.id) || unanswered || waiting) return [];
      const before = chain.find(standing);
      const replaces = before?.posting?.lines.length ? before.posting.id : undefined;
      if (replaces === undefined) return run.nothingToBook ? [] : [{ run: run.id }];
      return [{ run: run.id, replaces }];
    });
}
