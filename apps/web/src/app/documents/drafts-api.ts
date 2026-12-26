import { routes, type BillDraft, type BillDraftLine, type BillDraftList } from '../../../../../libs/api/src/routes.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import type { Api } from '../api.ts';

export type { BillDraft, BillDraftList };

const text = (value: unknown) => typeof value === 'string';
const optional = (value: unknown) => value === null || text(value);
const minor = (value: unknown) => value === null || (typeof value === 'string' && /^-?\d{1,15}$/.test(value));

const isLine = (line: Partial<BillDraftLine> | null) => [line?.description, line?.account, line?.taxCode].every(optional) && [line?.amount, line?.tax].every(minor);

const isDraft = (draft: Partial<BillDraft> | undefined) =>
  text(draft?.id) &&
  Number.isSafeInteger(draft.revision) &&
  [draft.supplier, draft.number, draft.date, draft.dueDate, draft.currency, draft.reference, draft.note].every(optional) &&
  Array.isArray(draft.lines) &&
  draft.lines.every(isLine);

const path = (route: string, id: string) => `/${route.replace(':id', encodeURIComponent(id))}`;

export async function draftPage(api: Api, after: string | null): Promise<BillDraftList> {
  const query = after === null ? '' : `?${new URLSearchParams({ after })}`;
  const body = (await api.get(`/${routes.purchaseDrafts}${query}`)) as Partial<BillDraftList> | undefined;
  if (!Array.isArray(body?.drafts) || !body.drafts.every(isDraft) || !optional(body.next)) throw badAnswer();
  return body as BillDraftList;
}

export async function oneDraft(api: Api, id: string): Promise<BillDraft> {
  const body = (await api.get(path(routes.purchaseDraft, id))) as Partial<BillDraft> | undefined;
  if (!isDraft(body)) throw badAnswer();
  return body as BillDraft;
}

export async function discardDraft(api: Api, id: string): Promise<void> {
  await api.post(path(routes.purchaseDraftDiscard, id), {});
}

export type Approving = { revision: number; supplyInfo?: 'held' | 'not_held'; anyway?: string };

export function approving(revision: number, supply: string, note: string | null): Approving {
  return {
    revision,
    ...((supply === 'held' || supply === 'not_held') && { supplyInfo: supply }),
    ...(note !== null && { anyway: note }),
  };
}

export async function approveDraft(api: Api, id: string, asked: Approving): Promise<string> {
  const body = (await api.post(path(routes.purchaseDraftApprove, id), asked)) as { id?: unknown } | undefined;
  if (typeof body?.id !== 'string') throw badAnswer();
  return body.id;
}
