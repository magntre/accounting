import { routes, type HeldInvoice, type HeldInvoices, type HeldReleased, type HeldRequest, type LeftInvoice } from '../../../../../libs/api/src/routes.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import type { Api } from '../api.ts';

export type { HeldInvoice, LeftInvoice };

const text = (value: unknown): value is string => typeof value === 'string';

const isTotal = ({ total, decimals }: Partial<HeldInvoice>) =>
  total === null ? decimals === null : text(total?.amount) && /^-?\d{1,15}$/.test(total.amount) && text(total.currency) && [0, 1, 2, 3, 4].includes(decimals as number);

const isShown = (value: Partial<LeftInvoice>) => [value?.number, value?.customer, value?.date].every(text) && isTotal(value);

const isNeeded = (list: unknown) => Array.isArray(list) && list.every((one) => text(one?.gateway) && text(one.currency));

const isHeld = (value: Partial<HeldInvoice>) =>
  isShown(value) && [value.invoiceId, value.content, value.reason].every(text) && [value.alike, value.leftBefore].every((list) => Array.isArray(list) && list.every(text)) && Number.isSafeInteger(value.leavesOut) && typeof value.dismissable === 'boolean' && typeof value.booked === 'boolean' && typeof value.leavable === 'boolean' && isNeeded(value.gateways);

const isDay = (value: unknown) => value === null || (text(value) && /^\d{4}-\d\d-\d\d$/.test(value));

const isLeft = (left: Partial<HeldInvoices['leftOut']> | undefined) => Number.isInteger(left?.count) && Array.isArray(left!.invoices) && left!.invoices.every(isShown);

export async function heldInvoices(api: Api, after: string | null): Promise<HeldInvoices> {
  const query = after === null ? '' : `?after=${encodeURIComponent(after)}`;
  const body = (await api.get(`/${routes.heldInvoices}${query}`)) as Partial<HeldInvoices> | undefined;
  if (!Array.isArray(body?.invoices) || !body.invoices.every(isHeld) || !(body.next === null || text(body.next)) || !isDay(body.openDay) || !isDay(body.startDay) || !isLeft(body.leftOut)) throw badAnswer();
  return body as HeldInvoices;
}

export async function releaseInvoice(api: Api, request: HeldRequest): Promise<HeldReleased> {
  const body = (await api.post(`/${routes.heldRelease}`, request)) as Partial<HeldReleased> | undefined;
  if (!['released', 'matched', 'held', 'stale'].includes(body?.outcome as string)) throw badAnswer();
  return body as HeldReleased;
}

export async function dismissInvoice(api: Api, request: HeldRequest): Promise<void> {
  const body = (await api.post(`/${routes.heldDismiss}`, request)) as { dismissed?: unknown } | undefined;
  if (body?.dismissed !== true) throw badAnswer();
}

export async function leaveOutInvoice(api: Api, request: HeldRequest): Promise<void> {
  const body = (await api.post(`/${routes.heldLeaveOut}`, request)) as { leftOut?: unknown } | undefined;
  if (body?.leftOut !== true) throw badAnswer();
}
