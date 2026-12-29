import type { InvoiceDraft, InvoiceDraftFields, InvoiceDraftList, InvoiceDraftRequest, InvoiceBuyer, InvoicePlan } from '../../../../../libs/api/src/routes.ts';
import { routes } from '../../../../../libs/api/src/routes.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import type { Api } from '../api.ts';
import { isPlan, isSharedDraft, money, optional, path, type BillDraftList, type BillPlan } from './drafts-api.ts';

const isDraft = (draft: Partial<InvoiceDraft> | undefined): draft is InvoiceDraft => isSharedDraft(draft, draft?.customer);

const checked = (body: unknown): InvoiceDraft => {
  const draft = body as Partial<InvoiceDraft> | undefined;
  if (!isDraft(draft)) throw badAnswer();
  return draft;
};

export async function invoiceDraftPage(api: Api, after: string | null): Promise<BillDraftList> {
  const query = after === null ? '' : `?${new URLSearchParams({ after })}`;
  const body = (await api.get(`/${routes.salesDrafts}${query}`)) as Partial<InvoiceDraftList> | undefined;
  if (!Array.isArray(body?.drafts) || !body.drafts.every(isDraft) || !optional(body.next)) throw badAnswer();
  return { drafts: body.drafts.map(({ customer, ...draft }) => ({ ...draft, supplier: customer, number: null, file: null })), next: body.next ?? null };
}

export async function oneInvoiceDraft(api: Api, id: string): Promise<InvoiceDraft> {
  return checked(await api.get(path(routes.salesDraft, id)));
}

export async function createInvoiceDraft(api: Api, id: string, fields: InvoiceDraftFields): Promise<void> {
  checked(await api.post(`/${routes.salesDrafts}`, { id, ...fields } satisfies InvoiceDraftRequest));
}

export async function changeInvoiceDraft(api: Api, id: string, revision: number, fields: InvoiceDraftFields): Promise<void> {
  checked(await api.post(path(routes.salesDraft, id), { revision, ...fields } satisfies InvoiceDraftFields & { revision: number }));
}

export async function discardInvoiceDraft(api: Api, id: string): Promise<void> {
  await api.post(path(routes.salesDraftDiscard, id), {});
}

export type InvoiceShown = BillPlan & Pick<InvoicePlan, 'number' | 'inBooks'>;

export async function planInvoiceDraft(api: Api, id: string, revision: number, buyer?: InvoiceBuyer): Promise<InvoiceShown> {
  const plan = (await api.post(path(routes.salesDraftApprovePlan, id), { revision, ...(buyer && { buyer }) })) as Partial<InvoiceShown> | undefined;
  if (typeof plan?.number !== 'string' || !isPlan(plan)) throw badAnswer();
  const { inBooks } = plan as Partial<InvoiceShown>;
  if (inBooks && !(money(inBooks.total) && money(inBooks.tax))) throw badAnswer();
  return plan as InvoiceShown;
}

export async function approveInvoiceDraft(api: Api, id: string, revision: number, bookOn: string | undefined, buyer?: InvoiceBuyer): Promise<string> {
  const body = (await api.post(path(routes.salesDraftApprove, id), { revision, ...(bookOn !== undefined && { bookOn }), ...(buyer && { buyer }) })) as { id?: unknown } | undefined;
  if (typeof body?.id !== 'string') throw badAnswer();
  return body.id;
}
