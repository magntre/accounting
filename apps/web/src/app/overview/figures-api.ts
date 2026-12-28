import { routes, type MenuFigures, type RefusedBooking, type RefusedBookings } from '../../../../../libs/api/src/routes.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import type { Api } from '../api.ts';

export type { MenuFigures, RefusedBooking, RefusedBookings };

const isCount = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;

const isText = (value: unknown) => typeof value === 'string';

const isFigures = ({ bankAccounts, heldInvoices, draftBills, refusedBookings, payRuns, gstReturn, openingGst = false }: MenuFigures) =>
  typeof openingGst === 'boolean' &&
  (bankAccounts === undefined || (Array.isArray(bankAccounts) && bankAccounts.every((each) => isText(each?.id) && isText(each.label) && isCount(each.toCode) && isCount(each.held) && (each.heldLine === undefined || isText(each.heldLine))))) &&
  [heldInvoices, draftBills, refusedBookings].every((count) => count === undefined || isCount(count)) &&
  (payRuns === undefined || (isCount(payRuns?.held) && isCount(payRuns.notBooked))) &&
  (!gstReturn || (isText(gstReturn.start) && isText(gstReturn.end) && isText(gstReturn.due) && Number.isSafeInteger(gstReturn.days)));

const isBooking = (value: RefusedBooking) =>
  [value?.key, value?.date, value?.what, value?.reason, value?.action].every(isText) &&
  Array.isArray(value.amounts) &&
  value.amounts.every(({ total, decimals }) => /^-?\d{1,30}$/.test(total?.amount) && isText(total.currency) && (decimals === null || isCount(decimals)));

export async function menuFigures(api: Api): Promise<MenuFigures> {
  const body = (await api.get(`/${routes.menuFigures}`)) as MenuFigures | undefined;
  if (!body || !isFigures(body)) throw badAnswer();
  return body;
}

export async function refusedBookings(api: Api): Promise<RefusedBookings> {
  const body = (await api.get(`/${routes.refusedPostings}`)) as Partial<RefusedBookings> | undefined;
  if (!body || !isCount(body.total) || !Array.isArray(body.bookings) || !body.bookings.every(isBooking)) throw badAnswer();
  return body as RefusedBookings;
}
