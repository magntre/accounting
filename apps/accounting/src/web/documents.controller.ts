import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { documentShows, routes, type DocumentDetail, type DocumentList, type DocumentShow } from '../../../../libs/api/src/routes.ts';
import { placeOf } from '../bank/pages.ts';
import { Database } from '../database/database.ts';
import { addCredit, readCredit } from '../documents/credits.ts';
import type { Kind } from '../documents/items.ts';
import { documentDetail, documentList } from '../documents/pages.ts';
import { ApiError, rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { allowed, readPurchases, readSales, writeCredits } from './permissions.ts';
import type { SignedInRequest } from './session.controller.ts';

@Controller()
export class DocumentsController {
  #database: Database;

  constructor(@Inject(Database) database: Database) {
    this.#database = database;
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
