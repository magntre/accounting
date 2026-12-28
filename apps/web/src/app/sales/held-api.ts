import { routes, type HeldInvoice, type HeldInvoices, type HeldReleased, type HeldRequest } from '../../../../../libs/api/src/routes.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import type { Api } from '../api.ts';

export type { HeldInvoice };

const text = (value: unknown): value is string => typeof value === 'string';

const isTotal = ({ total, decimals }: Partial<HeldInvoice>) =>
  total === null ? decimals === null : text(total?.amount) && /^-?\d{1,15}$/.test(total.amount) && text(total.currency) && [0, 1, 2, 3, 4].includes(decimals as number);

const isHeld = (value: Partial<HeldInvoice>) => [value?.invoiceId, value?.content, value?.number, value?.customer, value?.date, value?.reason].every(text) && isTotal(value);

export async function heldInvoices(api: Api, after: string | null): Promise<HeldInvoices> {
  const query = after === null ? '' : `?after=${encodeURIComponent(after)}`;
  const body = (await api.get(`/${routes.heldInvoices}${query}`)) as Partial<HeldInvoices> | undefined;
  if (!Array.isArray(body?.invoices) || !body.invoices.every(isHeld) || !(body.next === null || text(body.next)) || !(body.openDay === null || /^\d{4}-\d\d-\d\d$/.test(body.openDay!))) throw badAnswer();
  return body as HeldInvoices;
}

export async function releaseInvoice(api: Api, request: HeldRequest): Promise<HeldReleased> {
  const body = (await api.post(`/${routes.heldRelease}`, request)) as Partial<HeldReleased> | undefined;
  if (!['released', 'held', 'stale'].includes(body?.outcome as string)) throw badAnswer();
  return body as HeldReleased;
}

export async function dismissInvoice(api: Api, request: HeldRequest): Promise<void> {
  const body = (await api.post(`/${routes.heldDismiss}`, request)) as { dismissed?: unknown } | undefined;
  if (body?.dismissed !== true) throw badAnswer();
}
