import { Body, Controller, Get, HttpCode, Inject, Logger, Param, Post, Query, Req } from '@nestjs/common';
import { documentShows, routes, type DocumentDetail, type DocumentList, type DocumentShow } from '../../../../libs/api/src/routes.ts';
import { readNote } from '../bank/annotation.ts';
import { placeOf } from '../bank/pages.ts';
import { lateFor } from '../books/late.ts';
import type { Send } from '../books/submit-opening.ts';
import { Database } from '../database/database.ts';
import { isDate } from '../dates.ts';
import { addCredit, readCredit } from '../documents/credits.ts';
import type { Kind } from '../documents/items.ts';
import { documentDetail, documentList } from '../documents/pages.ts';
import { voidBill } from '../documents/void.ts';
import type { Reads } from '../reports/trial-balance.ts';
import { sendPending } from './books.controller.ts';
import { ApiError, rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { allowed, readPurchases, readSales, voidBills, writeCredits } from './permissions.ts';
import { ledgerFailure } from './report-queries.ts';
import { ledgerReads } from './reports.controller.ts';
import type { SignedInRequest } from './session.controller.ts';

@Controller()
export class DocumentsController {
  #database: Database;

  #send: Send | null;

  #ledger: Reads | null;

  constructor(
    @Inject(Database) database: Database,
    @Inject(sendPending) send: Send | null,
    @Inject(ledgerReads) ledger: Reads | null,
  ) {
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
  async credit(@Req() request: SignedInRequest, @Param('id') id: string, @Body() body: unknown): Promise<DocumentDetail> {
    if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
    const fields = readCredit(body);
    if (!fields) throw new ApiError('bad_request');
    const { tenant, user } = request.session!;
    const result = await addCredit(this.#database, tenant, id, fields, { by: { user }, now: new Date() });
    if (result === undefined) throw new ApiError('not_found');
    if (typeof result !== 'string') throw rejected(result);
    return this.#one(request, 'invoice', id);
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

  @Post(routes.purchaseBillVoid)
  @HttpCode(200)
  @Needs(voidBills)
  async void(@Req() request: SignedInRequest, @Param('id') id: string, @Body() body: unknown): Promise<object> {
    if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
    const asked = body as { reason?: unknown; bookOn?: unknown } | undefined;
    const reason = readNote(asked?.reason);
    const bookOn = asked?.bookOn;
    if (!reason || (bookOn !== undefined && (typeof bookOn !== 'string' || !isDate(bookOn)))) throw new ApiError('bad_request');
    const { tenant, user } = request.session!;
    const warn = (line: string) => new Logger(DocumentsController.name).warn(`tenant ${tenant}: ${line}`);
    const late = await lateFor({ database: this.#database, ledger: this.#ledger }, tenant, bookOn, warn).catch((error: unknown) => {
      throw ledgerFailure(error);
    });
    const voided = await voidBill(this.#database, this.#send, tenant, { id, reason, ...late }, { by: { user }, now: new Date() });
    if ('unknown' in voided) throw new ApiError('not_found');
    if ('refused' in voided) throw rejected(voided);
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
    return found;
  }
}
