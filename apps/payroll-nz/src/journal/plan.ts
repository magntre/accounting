import type { Answer, Posting } from './posting.ts';

export type Run = {
  readonly id: string;
  readonly replaces?: string;
  readonly approved: boolean;
  readonly posting?: Posting;
  readonly answer?: Answer;
  readonly answeredOn?: string;
};

export type Due = { readonly run: string; readonly posting?: Posting; readonly replaces?: string };

const final = (answer?: Answer) => answer?.state === 'BOOKED' || answer?.state === 'REFUSED';

const standing = ({ posting, answer }: Run) =>
  posting !== undefined && answer !== undefined && answer.state !== 'REFUSED' && answer.state !== 'NOT_SAVED';

function history(runs: readonly Run[]) {
  const byId = new Map(runs.map((run) => [run.id, run]));
  const ancestors = (run: Run): Run[] => {
    const earlier = run.replaces === undefined ? undefined : byId.get(run.replaces);
    return earlier ? [earlier, ...ancestors(earlier)] : [];
  };
  const superseded = new Set(runs.filter((run) => run.approved).flatMap((run) => ancestors(run).map(({ id }) => id)));
  return { ancestors, superseded };
}

const earliestFirst = (runs: readonly Run[], ancestors: (run: Run) => Run[]) =>
  [...runs].sort((a, b) => ancestors(a).length - ancestors(b).length);

export type Again = { readonly posting: Posting; readonly booked: boolean };

export function againSince(runs: readonly Run[], since: string): Again[] {
  const byId = new Map(runs.map((run) => [run.id, run]));
  const { ancestors } = history(runs);
  const wanted = new Set(runs.filter(({ answer, answeredOn }) => answer?.state === 'BOOKED' && answeredOn! >= since));
  for (const run of wanted) {
    const replaced = byId.get(run.posting!.replaces ?? '');
    if (replaced && replaced.answer?.state !== 'BOOKED') wanted.add(replaced);
  }
  return earliestFirst([...wanted], ancestors).map(({ posting, answer }) => ({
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
    posting && answer?.state === 'REFUSED' && !superseded.has(id) ? [{ run: id, payDate: posting.pay_date, answer }] : [],
  );
}

export function dueRuns(runs: readonly Run[]): Due[] {
  const { ancestors, superseded } = history(runs);

  return earliestFirst(runs, ancestors).flatMap((run): Due[] => {
      if (run.posting) {
        const { state, reason } = run.answer ?? {};
        const dropped = state === 'NOT_SAVED' && (reason === 'BEFORE_OPENING' || superseded.has(run.id));
        return final(run.answer) || dropped ? [] : [{ run: run.id, posting: run.posting }];
      }
      const chain = ancestors(run);
      const unanswered = chain.some((one) => one.posting && !one.answer);
      if (!run.approved || superseded.has(run.id) || unanswered) return [];
      const before = chain.find(standing);
      const replaces = before?.posting?.lines.length ? before.id : undefined;
      return [{ run: run.id, ...(replaces !== undefined && { replaces }) }];
    });
}
