import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { documentShows, routes, type BadDebtPlan, type BillPaymentPlan, type CreditPlan, type DocumentDetail, type DocumentList, type DocumentShow } from '../../../../libs/api/src/routes.ts';
import { readNote } from '../bank/annotation.ts';
import { placeOf } from '../bank/pages.ts';
import type { Send } from '../books/submit-opening.ts';
import { Database } from '../database/database.ts';
import { planBadDebt, readBadDebt, readBadDebtPlan, writeOffDebt } from '../documents/bad-debt.ts';
import { undoCredit } from '../documents/credit-undo.ts';
import { addCredit, planCredit, readCredit, readCreditPlan } from '../documents/credits.ts';
import type { Kind } from '../documents/items.ts';
import { documentDetail, documentList } from '../documents/pages.ts';
import { payOther, planOtherPayment, planRefund, readOtherPayment, refundThroughGateway, undoOtherPayment, undoRefund } from '../documents/paid-other.ts';
import { planHeldUse, readHeldUse, useHeld } from '../documents/held-use.ts';
import { planSetOff, readSetOff, setOff } from '../documents/set-off.ts';
import { voidDocument, type VoidKind, withClosedReversalDay } from '../documents/void.ts';
import { numberBill } from '../documents/number-bill.ts';
import { isBillNumber } from '../documents/drafts.ts';
import { readWriteOff, undoWriteOff, writeOffTax } from '../tax/write-off.ts';
import type { Refused } from '../refusal.ts';
import type { RateSettings } from '../fx/settings.ts';
import type { Reads } from '../reports/trial-balance.ts';
import { flag, sendPending } from './books.controller.ts';
import { ApiError, rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { requestedLate } from './late.ts';
import { ratesConfigured } from './rates.controller.ts';
import { allowed, approveDrafts, payBills, readPurchases, readSales, undoCodings, voidBills, voidInvoices, writeBillCredits, writeCredits, writeOffBillTax } from './permissions.ts';
import { ledgerReads } from './reports.controller.ts';
import type { SignedInRequest } from './session.controller.ts';

function answered<T extends object>(result: T | Refused | undefined): T {
  if (result === undefined) throw new ApiError('not_found');
  if ('refused' in result) throw rejected(result);
  return result as T;
}

@Controller()
export class DocumentsController {
  #database: Database;

  #send: Send | null;

  #ledger: Reads | null;

  #maxAgeDays: number;

  constructor(
    @Inject(Database) database: Database,
    @Inject(sendPending) send: Send | null,
    @Inject(ledgerReads) ledger: Reads | null,
    @Inject(ratesConfigured) { maxAgeDays }: RateSettings,
  ) {
    this.#maxAgeDays = maxAgeDays;
    this.#database = database;
    this.#send = send;
    this.#ledger = ledger;
  }

  @Get(routes.salesInvoices)
  @Needs(readSales)
  invoices(@Req() request: SignedInRequest, @Query() query: Record<string, unknown>): Promise<DocumentList> {
    return this.#list(request, 'invoice', query);
  }

  @Get(routes.salesInvoice)
  @Needs(readSales)
  invoice(@Req() request: SignedInRequest, @Param('id') id: string): Promise<DocumentDetail> {
    return this.#one(request, 'invoice', id);
  }

  @Post(`${routes.salesInvoice}/credits`)
  @HttpCode(200)
  @Needs(writeCredits)
  async credit(
    @Req() request: SignedInRequest,
    @Param('id') id: string,
    @Query() query: Record<string, unknown>,
    @Body() body: unknown,
  ): Promise<DocumentDetail> {
    if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
    const fields = readCredit(body);
    if (!fields) throw new ApiError('bad_request');
    const { tenant, user } = request.session!;
    const late = await requestedLate(this.#database, this.#ledger, tenant, query.bookOn);
    const result = await addCredit(this.#database, tenant, 'invoice', id, fields, { by: { user }, now: new Date(), ...late });
    if (result === undefined) throw new ApiError('not_found');
    if (typeof result !== 'string') throw rejected(result);
    return this.#one(request, 'invoice', id);
  }

  @Post(routes.salesInvoiceBadDebts)
  @HttpCode(200)
  @Needs(writeCredits)
  async badDebt(
    @Req() request: SignedInRequest,
    @Param('id') id: string,
    @Query() query: Record<string, unknown>,
    @Body() body: unknown,
  ): Promise<DocumentDetail> {
    if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
    const fields = readBadDebt(body);
    if (!fields) throw new ApiError('bad_request');
    const { tenant, user } = request.session!;
    const late = await requestedLate(this.#database, this.#ledger, tenant, query.bookOn);
    const result = await writeOffDebt(this.#database, tenant, id, fields, { by: { user }, now: new Date(), ...late });
    if (result === undefined) throw new ApiError('not_found');
    if (typeof result !== 'string') throw rejected(result);
    return this.#one(request, 'invoice', id);
  }

  @Post(routes.salesInvoiceBadDebtPlan)
  @HttpCode(200)
  @Needs(writeCredits)
  async badDebtPlan(
    @Req() request: SignedInRequest,
    @Param('id') id: string,
    @Query() query: Record<string, unknown>,
    @Body() body: unknown,
  ): Promise<BadDebtPlan> {
    if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
    const fields = readBadDebtPlan(body);
    if (!fields) throw new ApiError('bad_request');
    const { tenant } = request.session!;
    const late = await requestedLate(this.#database, this.#ledger, tenant, query.bookOn);
    return answered(await planBadDebt(this.#database, tenant, id, fields, { now: new Date(), ...late }));
  }

  @Post(`${routes.purchaseBill}/credits`)
  @HttpCode(200)
  @Needs(writeBillCredits)
  async billCredit(
    @Req() request: SignedInRequest,
    @Param('id') id: string,
    @Query() query: Record<string, unknown>,
    @Body() body: unknown,
  ): Promise<DocumentDetail> {
    if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
    const fields = readCredit(body);
    if (!fields) throw new ApiError('bad_request');
    const { tenant, user } = request.session!;
    const late = await requestedLate(this.#database, this.#ledger, tenant, query.bookOn);
    const result = await addCredit(this.#database, tenant, 'bill', id, fields, { by: { user }, now: new Date(), ...late });
    if (result === undefined) throw new ApiError('not_found');
    if (typeof result !== 'string') throw rejected(result);
    return this.#one(request, 'bill', id);
  }

  @Post(`${routes.purchaseBill}/credits/plan`)
  @HttpCode(200)
  @Needs(writeBillCredits)
  async billCreditPlan(
    @Req() request: SignedInRequest,
    @Param('id') id: string,
    @Query() query: Record<string, unknown>,
    @Body() body: unknown,
  ): Promise<CreditPlan> {
    if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
    const fields = readCreditPlan(body);
    if (!fields) throw new ApiError('bad_request');
    const { tenant } = request.session!;
    const late = await requestedLate(this.#database, this.#ledger, tenant, query.bookOn);
    const result = await planCredit(this.#database, tenant, 'bill', id, fields, { now: new Date(), ...late });
    if (result === undefined) throw new ApiError('not_found');
    if ('refused' in result) throw rejected(result);
    return result;
  }

  @Post(routes.salesInvoiceCreditUndo)
  @HttpCode(200)
  @Needs(writeCredits)
  async undoInvoiceCredit(
    @Req() request: SignedInRequest,
    @Param('id') id: string,
    @Param('credit') credit: string,
    @Query() query: Record<string, unknown>,
    @Body() body: unknown,
  ): Promise<{ id: string }> {
    return this.#undoCredit('invoice', request, { document: id, credit }, query, body);
  }

  @Post(routes.purchaseBillCreditUndo)
  @HttpCode(200)
  @Needs(writeBillCredits)
  async undoBillCredit(
    @Req() request: SignedInRequest,
    @Param('id') id: string,
    @Param('credit') credit: string,
    @Query() query: Record<string, unknown>,
    @Body() body: unknown,
  ): Promise<{ id: string }> {
    return this.#undoCredit('bill', request, { document: id, credit }, query, body);
  }

  async #undoCredit(
    of: Kind,
    request: SignedInRequest,
    ids: { document: string; credit: string },
    query: Record<string, unknown>,
    body: unknown,
  ): Promise<{ id: string }> {
    if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
    const { tenant, user } = request.session!;
    const late = await requestedLate(this.#database, this.#ledger, tenant, query.bookOn);
    return answered(await undoCredit(this.#database, this.#send, tenant, of, { ...ids, ...late }, { by: { user }, now: new Date() }));
  }

  @Post(routes.purchaseBillWriteOff)
  @HttpCode(200)
  @Needs(writeOffBillTax)
  async writeOff(
    @Req() request: SignedInRequest,
    @Param('id') id: string,
    @Query() query: Record<string, unknown>,
    @Body() body: unknown,
  ): Promise<{ id: string }> {
    if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
    const asked = readWriteOff(body);
    if (!asked) throw new ApiError('bad_request');
    const { tenant, user } = request.session!;
    const late = await requestedLate(this.#database, this.#ledger, tenant, query.bookOn);
    const given = { by: { user }, now: new Date(), ...late };
    return answered(await writeOffTax(this.#database, this.#send, tenant, id, asked, given));
  }

  @Post(routes.purchaseBillWriteOffUndo)
  @HttpCode(200)
  @Needs(writeOffBillTax)
  async undoWriteOff(
    @Req() request: SignedInRequest,
    @Param('id') document: string,
    @Param('writeOff') writeOff: string,
    @Query() query: Record<string, unknown>,
    @Body() body: unknown,
  ): Promise<{ id: string }> {
    if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
    const { tenant, user } = request.session!;
    const late = await requestedLate(this.#database, this.#ledger, tenant, query.bookOn);
    const asked = { document, writeOff, ...late };
    return answered(await undoWriteOff(this.#database, this.#send, tenant, asked, { by: { user }, now: new Date() }));
  }

  @Post(`${routes.salesInvoice}/credits/plan`)
  @HttpCode(200)
  @Needs(writeCredits)
  async creditPlan(
    @Req() request: SignedInRequest,
    @Param('id') id: string,
    @Query() query: Record<string, unknown>,
    @Body() body: unknown,
  ): Promise<CreditPlan> {
    if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
    const fields = readCreditPlan(body);
    if (!fields) throw new ApiError('bad_request');
    const { tenant } = request.session!;
    const late = await requestedLate(this.#database, this.#ledger, tenant, query.bookOn);
    const result = await planCredit(this.#database, tenant, 'invoice', id, fields, { now: new Date(), ...late });
    if (result === undefined) throw new ApiError('not_found');
    if ('refused' in result) throw rejected(result);
    return result;
  }

  @Post(routes.salesInvoiceHeldUses)
  @HttpCode(200)
  @Needs(writeCredits)
  async useMoneyHeld(
    @Req() request: SignedInRequest,
    @Param('id') id: string,
    @Query() query: Record<string, unknown>,
    @Body() body: unknown,
  ): Promise<{ id: string } | BillPaymentPlan> {
    if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
    const dryRun = flag(query.dryRun);
    const asked = readHeldUse(body);
    if (!asked) throw new ApiError('bad_request');
    const { tenant, user } = request.session!;
    const late = await requestedLate(this.#database, this.#ledger, tenant, query.bookOn);
    const given = { by: { user }, now: new Date(), ...late };
    if (dryRun) return answered(await planHeldUse(this.#database, tenant, id, asked, given));
    return answered(await useHeld(this.#database, this.#send, tenant, id, asked, given));
  }

  @Post(routes.salesInvoiceRefunds)
  @HttpCode(200)
  @Needs(writeCredits)
  async refund(
    @Req() request: SignedInRequest,
    @Param('id') id: string,
    @Query() query: Record<string, unknown>,
    @Body() body: unknown,
  ): Promise<{ id: string } | BillPaymentPlan> {
    if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
    const dryRun = flag(query.dryRun);
    const asked = readOtherPayment(body);
    if (!asked) throw new ApiError('bad_request');
    const { tenant, user } = request.session!;
    const late = await requestedLate(this.#database, this.#ledger, tenant, query.bookOn);
    const given = { by: { user }, now: new Date(), maxAgeDays: this.#maxAgeDays, ...late };
    if (dryRun) return answered(await planRefund(this.#database, tenant, id, asked, given));
    return answered(await refundThroughGateway(this.#database, this.#send, tenant, id, asked, given));
  }

  @Post(routes.salesInvoiceRefundUndo)
  @HttpCode(200)
  @Needs(undoCodings)
  async undoRefund(
    @Req() request: SignedInRequest,
    @Param('id') document: string,
    @Param('payment') payment: string,
    @Query() query: Record<string, unknown>,
    @Body() body: unknown,
  ): Promise<{ id: string }> {
    return this.#undo(undoRefund, request, { document, payment }, query, body);
  }

  @Post(routes.purchaseBillPaidOther)
  @HttpCode(200)
  @Needs(payBills)
  async payOther(
    @Req() request: SignedInRequest,
    @Param('id') id: string,
    @Query() query: Record<string, unknown>,
    @Body() body: unknown,
  ): Promise<{ id: string } | BillPaymentPlan> {
    if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
    const dryRun = flag(query.dryRun);
    const asked = readOtherPayment(body);
    if (!asked) throw new ApiError('bad_request');
    const { tenant, user } = request.session!;
    const late = await requestedLate(this.#database, this.#ledger, tenant, query.bookOn);
    const given = { by: { user }, now: new Date(), ...late };
    if (dryRun) return answered(await planOtherPayment(this.#database, tenant, id, asked, given));
    return answered(await payOther(this.#database, this.#send, tenant, id, asked, given));
  }

  @Post(routes.purchaseBillSetOffs)
  @HttpCode(200)
  @Needs(payBills)
  async setOff(
    @Req() request: SignedInRequest,
    @Param('id') id: string,
    @Query() query: Record<string, unknown>,
    @Body() body: unknown,
  ): Promise<{ id: string } | BillPaymentPlan> {
    if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
    const dryRun = flag(query.dryRun);
    const asked = readSetOff(body);
    if (!asked) throw new ApiError('bad_request');
    const { tenant, user } = request.session!;
    const late = await requestedLate(this.#database, this.#ledger, tenant, query.bookOn);
    const given = { by: { user }, now: new Date(), ...late };
    if (dryRun) return answered(await planSetOff(this.#database, tenant, id, asked, given));
    return answered(await setOff(this.#database, this.#send, tenant, id, asked, given));
  }

  @Post(routes.purchaseBillPaidOtherUndo)
  @HttpCode(200)
  @Needs(undoCodings)
  async undoOther(
    @Req() request: SignedInRequest,
    @Param('id') document: string,
    @Param('payment') payment: string,
    @Query() query: Record<string, unknown>,
    @Body() body: unknown,
  ): Promise<{ id: string }> {
    return this.#undo(undoOtherPayment, request, { document, payment }, query, body);
  }

  async #undo(
    undo: typeof undoRefund,
    request: SignedInRequest,
    ids: { document: string; payment: string },
    query: Record<string, unknown>,
    body: unknown,
  ): Promise<{ id: string }> {
    if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
    const { tenant, user } = request.session!;
    const late = await requestedLate(this.#database, this.#ledger, tenant, query.bookOn);
    const asked = { ...ids, ...late };
    return answered(await undo(this.#database, this.#send, tenant, asked, { by: { user }, now: new Date() }));
  }

  @Get(routes.purchaseBills)
  @Needs(readPurchases)
  bills(@Req() request: SignedInRequest, @Query() query: Record<string, unknown>): Promise<DocumentList> {
    return this.#list(request, 'bill', query);
  }

  @Get(routes.purchaseBill)
  @Needs(readPurchases)
  bill(@Req() request: SignedInRequest, @Param('id') id: string): Promise<DocumentDetail> {
    return this.#one(request, 'bill', id);
  }

  @Post(routes.salesInvoiceVoid)
  @HttpCode(200)
  @Needs(voidInvoices)
  voidInvoice(@Req() request: SignedInRequest, @Param('id') id: string, @Body() body: unknown): Promise<object> {
    return this.#void(request, 'invoice', id, body);
  }

  @Post(routes.purchaseBillVoid)
  @HttpCode(200)
  @Needs(voidBills)
  void(@Req() request: SignedInRequest, @Param('id') id: string, @Body() body: unknown): Promise<object> {
    return this.#void(request, 'bill', id, body);
  }

  async #void(request: SignedInRequest, kind: VoidKind, id: string, body: unknown): Promise<object> {
    if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
    const asked = body as { reason?: unknown; bookOn?: unknown } | undefined;
    const reason = readNote(asked?.reason);
    if (!reason) throw new ApiError('bad_request');
    const { tenant, user } = request.session!;
    const late = await requestedLate(this.#database, this.#ledger, tenant, asked?.bookOn);
    const voided = await voidDocument(this.#database, this.#send, tenant, { kind, id, reason, ...late }, { by: { user }, now: new Date() });
    if ('unknown' in voided) throw new ApiError('not_found');
    if ('refused' in voided) throw rejected(voided);
    return {};
  }

  @Post(routes.purchaseBillNumber)
  @HttpCode(200)
  @Needs(approveDrafts)
  async number(@Req() request: SignedInRequest, @Param('id') id: string, @Body() body: unknown): Promise<object> {
    if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
    const given = (body as { number?: unknown } | undefined)?.number;
    const number = typeof given === 'string' ? given.trim() : '';
    if (!isBillNumber(number)) throw new ApiError('bad_request');
    const { tenant, user } = request.session!;
    const numbered = await numberBill(this.#database, tenant, { id, number }, { by: { user }, now: new Date() });
    if ('unknown' in numbered) throw new ApiError('not_found');
    if ('refused' in numbered) throw rejected(numbered);
    return {};
  }

  async #list(request: SignedInRequest, kind: Kind, { before, show, search }: Record<string, unknown>): Promise<DocumentList> {
    if (before !== undefined && (typeof before !== 'string' || !placeOf(before))) throw new ApiError('bad_request');
    if (show !== undefined && !documentShows.includes(show as DocumentShow)) throw new ApiError('bad_request');
    if (search !== undefined && (typeof search !== 'string' || !/^\P{Cc}{0,100}$/u.test(search))) throw new ApiError('bad_request');
    return documentList(this.#database, request.session!.tenant, kind, { before, show: show as DocumentShow | undefined, search });
  }

  async #one(request: SignedInRequest, kind: Kind, id: string): Promise<DocumentDetail> {
    const { tenant, role } = request.session!;
    const found = await documentDetail(this.#database, tenant, kind, id, (permission) => allowed(role, permission));
    if (!found) throw new ApiError('not_found');
    return withClosedReversalDay(this.#database, tenant, found);
  }
}
