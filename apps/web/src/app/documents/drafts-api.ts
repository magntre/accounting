import type { BillDraft, BillDraftRequest, BillDraftDetail, BillDraftFields, BillDraftLine, BillDraftList, BillDraftListed, BillPlan, InvoiceDraftLine, Money } from '../../../../../libs/api/src/routes.ts';
import { routes } from '../../../../../libs/api/src/routes.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import { ApiError, type Api } from '../api.ts';
import { isMoved } from '../moved-words.ts';
import { oneDocument } from './documents-api.ts';
import type { Became } from './draft-view.ts';

export type { BillDraft, BillDraftDetail, BillDraftList, BillDraftListed, BillPlan };

export const text = (value: unknown) => typeof value === 'string';
export const optional = (value: unknown) => value === null || text(value);
const minor = (value: unknown) => value === null || (typeof value === 'string' && /^-?\d{1,15}$/.test(value));

const isLine = (line: Partial<InvoiceDraftLine> | null) => [line?.description, line?.account, line?.taxCode, line?.taxReason ?? null].every(optional) && [line?.amount, line?.tax].every(minor);

export const isSharedDraft = (draft: Partial<Omit<BillDraft, 'supplier' | 'number'>> | undefined, ...own: unknown[]) =>
  text(draft?.id) &&
  Number.isSafeInteger(draft.revision) &&
  [draft.date, draft.dueDate, draft.currency, draft.reference, draft.note, ...own].every(optional) &&
  Array.isArray(draft.lines) &&
  draft.lines.every(isLine);

const isDraft = (draft: Partial<BillDraft> | undefined) => isSharedDraft(draft, draft?.supplier, draft?.number);

export const money = (value: Partial<Money> | undefined) => typeof value?.amount === 'string' && /^-?\d{1,30}$/.test(value.amount) && text(value.currency);
const all = <T>(list: readonly T[] | undefined, is: (each: Partial<T> | undefined) => boolean) => Array.isArray(list) && list.every(is);

export const isPlan = (plan: Partial<BillPlan> | undefined): plan is BillPlan =>
  text(plan?.date) &&
  optional(plan.dueDate) &&
  (plan.rate === null || [plan.rate?.quoted, plan.rate?.quote, plan.rate?.date, plan.rate?.source].every(text)) &&
  text(plan.contact?.name) &&
  optional(plan.contact.id) &&
  all(plan.entry, (each) => text(each?.code) && text(each.name) && (each.side === 'debit' || each.side === 'credit') && money(each.amount)) &&
  all(plan.tax, (each) => text(each?.code) && money(each.net) && money(each.tax)) &&
  all(plan.warnings, (each) => [each?.code, each?.value, each?.message].every(text)) &&
  isMoved(plan.moved);

export const draftLines = (lines: unknown) => Array.isArray(lines) && lines.every(isLine);

export const path = (route: string, id: string) => `/${route.replace(':id', encodeURIComponent(id))}`;

export async function draftPage(api: Api, after: string | null): Promise<BillDraftList> {
  const query = after === null ? '' : `?${new URLSearchParams({ after })}`;
  const body = (await api.get(`/${routes.purchaseDrafts}${query}`)) as Partial<BillDraftList> | undefined;
  if (!Array.isArray(body?.drafts) || !body.drafts.every((draft) => isDraft(draft) && optional(draft.file)) || !optional(body.next)) throw badAnswer();
  return body as BillDraftList;
}

export async function oneDraft(api: Api, id: string): Promise<BillDraftDetail> {
  const body = (await api.get(path(routes.purchaseDraft, id))) as Partial<BillDraftDetail> | undefined;
  if (!isDraft(body) || typeof body!.repeated !== 'boolean') throw badAnswer();
  return body as BillDraftDetail;
}

export async function becameOfDraft(api: Api, id: string): Promise<Became> {
  try {
    await oneDocument(api, 'purchases', id);
    return 'approved';
  } catch (error) {
    return error instanceof ApiError && error.status === 404 ? 'discarded' : null;
  }
}

export async function createDraft(api: Api, id: string, fields: BillDraftFields): Promise<void> {
  const body = (await api.post(`/${routes.purchaseDrafts}`, { id, ...fields } satisfies BillDraftRequest)) as Partial<BillDraft> | undefined;
  if (!isDraft(body)) throw badAnswer();
}

export async function changeDraft(api: Api, id: string, revision: number, fields: BillDraftFields): Promise<void> {
  const body = (await api.post(path(routes.purchaseDraft, id), { revision, ...fields })) as Partial<BillDraft> | undefined;
  if (!isDraft(body)) throw badAnswer();
}

export async function discardDraft(api: Api, id: string): Promise<void> {
  await api.post(path(routes.purchaseDraftDiscard, id), {});
}

export type Approving = { revision: number; supplyInfo?: 'held' | 'not_held'; anyway?: string; bookOn?: string };

export function approving(revision: number, supply: string, note: string | null, bookOn?: string): Approving {
  return {
    revision,
    ...((supply === 'held' || supply === 'not_held') && { supplyInfo: supply }),
    ...(note !== null && { anyway: note }),
    ...(bookOn && { bookOn }),
  };
}

export async function planDraft(api: Api, id: string, asked: Approving): Promise<BillPlan> {
  const body = (await api.post(path(routes.purchaseDraftApprovePlan, id), asked)) as Partial<BillPlan> | undefined;
  if (!isPlan(body)) throw badAnswer();
  return body;
}

export async function approveDraft(api: Api, id: string, asked: Approving): Promise<string> {
  const body = (await api.post(path(routes.purchaseDraftApprove, id), asked)) as { id?: unknown } | undefined;
  if (typeof body?.id !== 'string') throw badAnswer();
  return body.id;
}
