import { routes, type RefusedStep, type MenuFigures, type RefusedBooking, type RefusedBookings } from '../../../../../libs/api/src/routes.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import type { Api } from '../api.ts';
import { onDay } from '../moved-words.ts';

export type { MenuFigures, RefusedBooking, RefusedBookings };

const isCount = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;

const isText = (value: unknown) => typeof value === 'string';

const isFigures = ({ bankAccounts, heldInvoices, draftBills, refusedBookings, payRuns, gstReturn, openingGst = false }: MenuFigures) =>
  typeof openingGst === 'boolean' &&
  (bankAccounts === undefined || (Array.isArray(bankAccounts) && bankAccounts.every((each) => isText(each?.id) && isText(each.label) && isCount(each.toCode) && isCount(each.held) && (each.heldLine === undefined || isText(each.heldLine))))) &&
  [heldInvoices, draftBills, refusedBookings].every((count) => count === undefined || isCount(count)) &&
  (payRuns === undefined || (isCount(payRuns?.held) && isCount(payRuns.notBooked))) &&
  (!gstReturn || (isText(gstReturn.start) && isText(gstReturn.end) && isText(gstReturn.due) && Number.isSafeInteger(gstReturn.days)));

const stepRoutes: Record<RefusedStep, string> = {
  journal: routes.refusedJournal,
  invoice: routes.refusedInvoice,
  invoice_credit: routes.refusedInvoiceCredit,
  bill_credit: routes.refusedBillCredit,
  payment: routes.refusedPayment,
  bill: routes.refusedBill,
  rounding: routes.refusedRounding,
  pay_run: routes.refusedPayRun,
};

const onLine = (route: string, posting: string) => `/${route.replace(':posting', encodeURIComponent(posting))}`;

export async function bookAgain(api: Api, step: RefusedStep, posting: string, bookOn?: string): Promise<void> {
  await api.post(`${onLine(stepRoutes[step], posting)}${onDay(bookOn)}`, {});
}

export async function markDealt(api: Api, posting: string, note: string): Promise<void> {
  await api.post(onLine(routes.refusedDealt, posting), { note });
}

const isBooking = (value: RefusedBooking) =>
  [value?.posting, value?.key, value?.date, value?.what, value?.reason, value?.action].every(isText) &&
  (value.step === undefined || Object.hasOwn(stepRoutes, value.step)) &&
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
