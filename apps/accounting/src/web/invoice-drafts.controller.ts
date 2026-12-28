import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { routes, type InvoiceDraft, type InvoiceDraftList } from '../../../../libs/api/src/routes.ts';
import { Database, isTenant as isUuid } from '../database/database.ts';
import {
  changeInvoiceDraft,
  createInvoiceDraft,
  discardInvoiceDraft,
  findInvoiceDraft,
  listInvoiceDrafts,
  readInvoiceFields,
} from '../documents/invoice-drafts.ts';
import { context, saved } from './drafts.controller.ts';
import { ApiError } from './errors.ts';
import { Needs } from './needs.ts';
import { readSales, writeSalesDrafts } from './permissions.ts';
import type { SignedInRequest } from './session.controller.ts';

function requested(body: unknown) {
  if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
  const fields = readInvoiceFields(body);
  if (!fields) throw new ApiError('bad_request');
  const { id, revision } = body as { id?: unknown; revision?: unknown };
  return { id, revision, fields };
}

@Controller()
export class InvoiceDraftsController {
  #database: Database;

  constructor(@Inject(Database) database: Database) {
    this.#database = database;
  }

  @Get(routes.salesDrafts)
  @Needs(readSales)
  async list(@Req() request: SignedInRequest, @Query('after') after: unknown): Promise<InvoiceDraftList> {
    if (after !== undefined && (typeof after !== 'string' || !isUuid(after))) throw new ApiError('bad_request');
    return listInvoiceDrafts(this.#database, request.session!.tenant, after);
  }

  @Get(routes.salesDraft)
  @Needs(readSales)
  async one(@Req() request: SignedInRequest, @Param('id') id: string): Promise<InvoiceDraft> {
    const found = await findInvoiceDraft(this.#database, request.session!.tenant, id);
    if (!found) throw new ApiError('not_found');
    return found;
  }

  @Post(routes.salesDrafts)
  @HttpCode(200)
  @Needs(writeSalesDrafts)
  async create(@Req() request: SignedInRequest, @Body() body: unknown): Promise<InvoiceDraft> {
    const { id, fields } = requested(body);
    if (typeof id !== 'string' || !isUuid(id)) throw new ApiError('bad_request');
    return saved(await createInvoiceDraft(this.#database, request.session!.tenant, id, fields, context(request)));
  }

  @Post(routes.salesDraft)
  @HttpCode(200)
  @Needs(writeSalesDrafts)
  async change(@Req() request: SignedInRequest, @Param('id') id: string, @Body() body: unknown): Promise<InvoiceDraft> {
    const { revision, fields } = requested(body);
    if (typeof revision !== 'number' || !Number.isInteger(revision)) throw new ApiError('bad_request');
    return saved(await changeInvoiceDraft(this.#database, request.session!.tenant, id, revision, fields, context(request)));
  }

  @Post(routes.salesDraftDiscard)
  @HttpCode(200)
  @Needs(writeSalesDrafts)
  async discard(@Req() request: SignedInRequest, @Param('id') id: string): Promise<object> {
    if (!(await discardInvoiceDraft(this.#database, request.session!.tenant, id, context(request)))) throw new ApiError('not_found');
    return {};
  }
}
