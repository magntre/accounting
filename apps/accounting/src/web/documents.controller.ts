import { Controller, Get, Inject, Param, Query, Req } from '@nestjs/common';
import { routes, type DocumentDetail, type DocumentList } from '../../../../libs/api/src/routes.ts';
import { placeOf } from '../bank/pages.ts';
import { Database } from '../database/database.ts';
import type { Kind } from '../documents/items.ts';
import { documentDetail, documentList } from '../documents/pages.ts';
import { ApiError } from './errors.ts';
import { Needs } from './needs.ts';
import { allowed, readPurchases, readSales } from './permissions.ts';
import type { SignedInRequest } from './session.controller.ts';

@Controller()
export class DocumentsController {
  #database: Database;

  constructor(@Inject(Database) database: Database) {
    this.#database = database;
  }

  @Get(routes.salesInvoices)
  @Needs(readSales)
  invoices(@Req() request: SignedInRequest, @Query('before') before: unknown): Promise<DocumentList> {
    return this.#list(request, 'invoice', before);
  }

  @Get(routes.salesInvoice)
  @Needs(readSales)
  invoice(@Req() request: SignedInRequest, @Param('id') id: string): Promise<DocumentDetail> {
    return this.#one(request, 'invoice', id);
  }

  @Get(routes.purchaseBills)
  @Needs(readPurchases)
  bills(@Req() request: SignedInRequest, @Query('before') before: unknown): Promise<DocumentList> {
    return this.#list(request, 'bill', before);
  }

  @Get(routes.purchaseBill)
  @Needs(readPurchases)
  bill(@Req() request: SignedInRequest, @Param('id') id: string): Promise<DocumentDetail> {
    return this.#one(request, 'bill', id);
  }

  async #list(request: SignedInRequest, kind: Kind, before: unknown): Promise<DocumentList> {
    if (before !== undefined && (typeof before !== 'string' || !placeOf(before))) throw new ApiError('bad_request');
    return documentList(this.#database, request.session!.tenant, kind, before);
  }

  async #one(request: SignedInRequest, kind: Kind, id: string): Promise<DocumentDetail> {
    const { tenant, role } = request.session!;
    const found = await documentDetail(this.#database, tenant, kind, id, (permission) => allowed(role, permission));
    if (!found) throw new ApiError('not_found');
    return found;
  }
}
