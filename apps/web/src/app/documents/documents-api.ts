import { documentShows, routes, type BillPaymentPlan, type CreditNoteFields, type CreditPlan, type BadDebtFields, type BadDebtPlan, type BadDebtPlanFields, type CreditPlanFields, type DocumentCredit, type DocumentDetail, type DocumentList, type DocumentPayment, type DocumentRow, type DocumentShow, type Money, type SupplyInfoRequest } from '../../../../../libs/api/src/routes.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import type { Api } from '../api.ts';
import { isMoved, onDay } from '../moved-words.ts';

export { documentShows };
export type { DocumentDetail, DocumentRow, DocumentShow };
export type Asked = { readonly show: DocumentShow; readonly search: string };
export const openOnes: Asked = { show: 'open', search: '' };
export type Paid = Pick<DocumentDetail, 'decimals'> & { payments: DocumentPayment[] };
export type Kind = 'sales' | 'purchases';

const paths = {
  sales: { list: routes.salesInvoices, one: routes.salesInvoice },
  purchases: { list: routes.purchaseBills, one: routes.purchaseBill },
};

const text = (value: unknown): value is string => typeof value === 'string';

const isMoney = (money: Partial<Money> | undefined) => text(money?.amount) && /^-?\d{1,18}$/.test(money.amount) && text(money.currency);

export const isRow = (row: Partial<DocumentRow>) =>
  [row?.id, row?.number, row?.party, row?.date, row?.currency].every(text) &&
  (row.dueDate === null || text(row.dueDate)) &&
  typeof row.sent === 'boolean' &&
  (row.decimals === null || [0, 1, 2, 3, 4].includes(row.decimals as number)) &&
  [row.total, row.paid, row.credited, row.owing, row.notBooked].every(isMoney);

export async function documentPage(api: Api, kind: Kind, before: string | null, { show, search }: Asked = openOnes): Promise<DocumentList> {
  const asked = new URLSearchParams();
  if (show !== 'open') asked.set('show', show);
  if (search) asked.set('search', search);
  if (before !== null) asked.set('before', before);
  const query = asked.size ? `?${asked}` : '';
  const body = (await api.get(`/${paths[kind].list}${query}`)) as Partial<DocumentList> | undefined;
  if (!Array.isArray(body?.documents) || !body.documents.every(isRow) || !(body.next === null || text(body.next))) throw badAnswer();
  return body as DocumentList;
}

const atBill = (route: string, id: string, payment = '') => `/${route.replace(':id', encodeURIComponent(id)).replace(':payment', encodeURIComponent(payment))}`;

export async function writeOffTax(api: Api, bill: string, asked: { id: string; due: string; reason: string }, bookOn?: string): Promise<void> {
  await api.post(`${atBill(routes.purchaseBillWriteOff, bill)}${onDay(bookOn)}`, asked);
}

export async function undoWriteOff(api: Api, bill: string, writeOff: string, bookOn?: string): Promise<void> {
  await api.post(`${atBill(routes.purchaseBillWriteOffUndo.replace(':writeOff', encodeURIComponent(writeOff)), bill)}${onDay(bookOn)}`, {});
}

export async function recordSupplyInfo(api: Api, bill: string, heldOn: string): Promise<void> {
  const asked: SupplyInfoRequest = { heldOn };
  await api.post(atBill(routes.billSupplyInfo, bill), asked);
}

export async function withdrawSupplyInfo(api: Api, bill: string): Promise<void> {
  await api.post(atBill(routes.billSupplyInfoWithdraw, bill), {});
}

export async function payOther(api: Api, id: string, paid: { id: string; date: string; account: string; amount: string }, bookOn?: string): Promise<void> {
  await api.post(`${atBill(routes.purchaseBillPaidOther, id)}${onDay(bookOn)}`, paid);
}

export async function refundInvoice(api: Api, id: string, paid: { id: string; date: string; account: string; amount: string }, bookOn?: string): Promise<void> {
  await api.post(`${atBill(routes.salesInvoiceRefunds, id)}${onDay(bookOn)}`, paid);
}

export async function planOtherPayment(api: Api, id: string, paid: { id: string; date: string; account: string; amount: string }): Promise<BillPaymentPlan> {
  return billPlan(await api.post(`${atBill(routes.purchaseBillPaidOther, id)}?dryRun=true`, paid));
}

export async function planRefundPayment(api: Api, id: string, paid: { id: string; date: string; account: string; amount: string }): Promise<BillPaymentPlan> {
  return billPlan(await api.post(`${atBill(routes.salesInvoiceRefunds, id)}?dryRun=true`, paid));
}

function billPlan(answer: unknown): BillPaymentPlan {
  const body = answer as Partial<BillPaymentPlan> | undefined;
  if (!Array.isArray(body?.entry) || !body.entry.every((line) => text(line.code) && text(line.name) && isMoney(line.amount))) throw badAnswer();
  if (!Array.isArray(body.tax) || !body.tax.every((row) => text(row.code) && isMoney(row.net) && isMoney(row.tax))) throw badAnswer();
  if (body.warnings !== undefined && !(Array.isArray(body.warnings) && body.warnings.every(text))) throw badAnswer();
  return body as BillPaymentPlan;
}

type SetOffAsked = { id: string; date: string; from: string; amount: string };

export async function recordSetOff(api: Api, bill: string, asked: SetOffAsked, bookOn?: string): Promise<void> {
  await api.post(`${atBill(routes.purchaseBillSetOffs, bill)}${onDay(bookOn)}`, asked);
}

export async function planSetOff(api: Api, bill: string, asked: SetOffAsked): Promise<BillPaymentPlan> {
  return billPlan(await api.post(`${atBill(routes.purchaseBillSetOffs, bill)}?dryRun=true`, asked));
}

const undos = { sales: routes.salesInvoiceRefundUndo, purchases: routes.purchaseBillPaidOtherUndo };

export async function takeBackPayment(api: Api, kind: Kind, id: string, payment: string, bookOn?: string): Promise<void> {
  await api.post(`${atBill(undos[kind], id, payment)}${onDay(bookOn)}`, {});
}

export async function undoCreditNote(api: Api, kind: Kind, id: string, credit: string, bookOn?: string): Promise<void> {
  await api.post(`${atCredited(kind, id)}/credits/${encodeURIComponent(credit)}/undo${onDay(bookOn)}`, {});
}

const eventKinds = {
  entered: false, received: false, approved: false, booked: false, file_added: false, file_removed: false,
  paid: true, payment_undone: true, credited: true, credit_undone: true, supply_information: false, supply_information_withdrawn: false, voided: false, numbered: false,
  tax_written_off: true, tax_write_off_undone: true,
  debt_written_off: true, debt_write_off_undone: true, debt_recovered: true, debt_recovery_undone: true,
} satisfies Record<DocumentDetail['history'][number]['what'], boolean>;

const creditStates = { booked: true, pending: true, not_booked: true } satisfies Record<DocumentCredit['booked'], true>;

type TaxWriteOffs = NonNullable<DocumentDetail['payments'][number]['writeOffs']>;

function isWriteOffs(offered: Partial<TaxWriteOffs> | undefined): boolean {
  if (offered === undefined) return true;
  const item = (each: { line?: unknown; amount?: Money; decimals?: unknown }) => typeof each.line === 'number' && isMoney(each.amount) && (each.decimals === null || typeof each.decimals === 'number');
  return Array.isArray(offered.writable) && offered.writable.every((each) => item(each) && text(each.due)) &&
    Array.isArray(offered.written) && offered.written.every((each) => item(each) && [each.id, each.day, each.reason].every(text) && ['booked', 'pending', 'not_booked'].includes(each.booked) && typeof each.undoable === 'boolean');
}

export async function oneDocument(api: Api, kind: Kind, id: string): Promise<DocumentDetail> {
  const body = (await api.get(`/${paths[kind].one.replace(':id', encodeURIComponent(id))}`)) as Partial<DocumentDetail> | undefined;
  const paid = (payment: Partial<DocumentDetail['payments'][number]> | null) =>
    text(payment?.date) && isMoney(payment.amount) && ['bank', 'sender', 'other'].includes(payment.from as string) && ['booked', 'pending', 'not_booked', 'reversed', 'dealt'].includes(payment.booked as string);
  const line = (each: Partial<DocumentDetail['lines'][number]> | null) => text(each?.account?.code) && text(each.account.name) && [each.net, each.tax, each.gross].every(isMoney);
  if (!body || !isRow(body) || !Array.isArray(body.payments) || !body.payments.every(paid) || !body.payments.every(({ writeOffs }) => isWriteOffs(writeOffs))) throw badAnswer();
  const reached = body.contact === null || Array.isArray(body.contact?.addressLines);
  const banked = body.payments.every(({ bankLine }) => bankLine === null || (text(bankLine?.account) && text(bankLine.date)));
  if (!reached || !banked) throw badAnswer();
  const state = (booking: Partial<DocumentDetail['booking']> | undefined) => ['booked', 'pending', 'refused', 'none'].includes(booking?.state as string);
  const voided = body.voided === null || (text(body.voided?.at) && !Number.isNaN(Date.parse(body.voided.at)) && text(body.voided.reason) && state(body.voided.booking));
  const event = (each: Partial<DocumentDetail['history'][number]> | null) =>
    text(each?.at) && !Number.isNaN(Date.parse(each.at)) && text(each.what) && Object.hasOwn(eventKinds, each.what) &&
    [each.by, each.name].every((value) => value === null || text(value)) && (eventKinds[each.what] ? isMoney(each.amount ?? undefined) : each.amount === null) &&
    (!['credited', 'credit_undone'].includes(each.what!) || text(each.name));
  if (!Array.isArray(body.history) || !body.history.every(event)) throw badAnswer();
  if (!voided || !Array.isArray(body.actions) || !body.actions.every(text)) throw badAnswer();
  const credited = (each: Partial<DocumentDetail['credits'][number]> | null) =>
    [each?.id, each?.number, each?.date, each?.reason].every(text) && isMoney(each!.amount) && Object.hasOwn(creditStates, each!.booked as string);
  if (!Array.isArray(body.credits) || !body.credits.every(credited) || !body.credits.every(({ writeOffs }) => isWriteOffs(writeOffs))) throw badAnswer();
  if (!Array.isArray(body.lines) || !body.lines.every(line) || ![body.net, body.tax].every(isMoney) || !state(body.booking)) throw badAnswer();
  if (body.bookedOn !== undefined && !(text(body.bookedOn) && !Number.isNaN(Date.parse(body.bookedOn)))) throw badAnswer();
  if (body.bookAgain !== undefined && !text(body.bookAgain)) throw badAnswer();
  const heldOn = body.taxInvoice?.heldOn;
  if (body.taxInvoice !== undefined && !(heldOn === null || (text(heldOn) && !Number.isNaN(Date.parse(heldOn))))) throw badAnswer();
  const leftOut = (each: Partial<NonNullable<DocumentDetail['paymentsLeftOut']>[number]> | null) =>
    [each?.payment, each?.date, each?.by, each?.note].every(text) && text(each!.at) && !Number.isNaN(Date.parse(each!.at)) && isMoney(each!.amount);
  if (body.paymentsLeftOut !== undefined && !(Array.isArray(body.paymentsLeftOut) && body.paymentsLeftOut.every(leftOut))) throw badAnswer();
  return body as DocumentDetail;
}

export async function bookLeftOutPayment(api: Api, id: string, payment: string, bookOn?: string): Promise<void> {
  await api.post(`${atBill(routes.salesInvoiceLeftOutBook, id)}${onDay(bookOn)}`, { payment });
}

export async function numberBill(api: Api, id: string, number: string): Promise<void> {
  await api.post(`/${routes.purchaseBillNumber.replace(':id', encodeURIComponent(id))}`, { number });
}

export async function voidDocument(api: Api, kind: Kind, id: string, asked: { reason: string; bookOn?: string }): Promise<void> {
  await api.post(`/${(kind === 'sales' ? routes.salesInvoiceVoid : routes.purchaseBillVoid).replace(':id', encodeURIComponent(id))}`, asked);
}

const credited = { sales: routes.salesInvoice, purchases: routes.purchaseBill } satisfies Record<Kind, string>;
const atCredited = (kind: Kind, id: string) => `/${credited[kind].replace(':id', encodeURIComponent(id))}`;

export async function planCredit(api: Api, kind: Kind, id: string, wanted: CreditPlanFields): Promise<CreditPlan> {
  const body = (await api.post(`${atCredited(kind, id)}/credits/plan`, wanted)) as Partial<CreditPlan> | undefined;
  const entry = (each: Partial<CreditPlan['entries'][number]> | null) =>
    text(each?.account?.code) && text(each.account.name) && ['debit', 'credit'].includes(each.side as string) && isMoney(each.amount);
  if (!Array.isArray(body?.entries) || !body.entries.every(entry) || ![body.gross, body.tax].every(isMoney) || !isMoved(body.moved) || !Array.isArray(body.warnings) || !body.warnings.every((each) => [each?.code, each?.value, each?.message].every(text))) throw badAnswer();
  return body as CreditPlan;
}

export async function planBadDebt(api: Api, id: string, wanted: BadDebtPlanFields): Promise<BadDebtPlan> {
  const body = (await api.post(`/${routes.salesInvoiceBadDebtPlan.replace(':id', encodeURIComponent(id))}`, wanted)) as Partial<BadDebtPlan> | undefined;
  const entry = (each: Partial<BadDebtPlan['entries'][number]> | null) =>
    text(each?.account?.code) && text(each.account.name) && ['debit', 'credit'].includes(each.side as string) && isMoney(each.amount);
  if (!Array.isArray(body?.entries) || !body.entries.every(entry) || ![body.most, body.gross, body.tax, body.gstClaimed].every(isMoney) || !isMoved(body.moved)) throw badAnswer();
  return body as BadDebtPlan;
}

export async function bookBadDebt(api: Api, id: string, fields: BadDebtFields, bookOn?: string): Promise<void> {
  await api.post(`/${routes.salesInvoiceBadDebts.replace(':id', encodeURIComponent(id))}${onDay(bookOn)}`, fields);
}

export async function bookCredit(api: Api, kind: Kind, id: string, note: CreditNoteFields, bookOn?: string): Promise<void> {
  await api.post(`${atCredited(kind, id)}/credits${onDay(bookOn)}`, note);
}
