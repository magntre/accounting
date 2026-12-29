import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { routes, type InvoiceApproved, type InvoiceBuyer, type InvoiceDraft, type InvoiceDraftList, type InvoicePlan, type InvoiceSettings } from '../../../../libs/api/src/routes.ts';
import type { Send } from '../books/submit-opening.ts';
import { Database, isTenant as isUuid } from '../database/database.ts';
import { approveInvoice, planInvoice } from '../documents/approve-invoice.ts';
import {
  changeInvoiceDraft,
  createInvoiceDraft,
  discardInvoiceDraft,
  findInvoiceDraft,
  listInvoiceDrafts,
  readInvoiceFields,
} from '../documents/invoice-drafts.ts';
import type { RateSettings } from '../fx/settings.ts';
import type { Reads } from '../reports/trial-balance.ts';
import { sendPending } from './books.controller.ts';
import { context, saved } from './drafts.controller.ts';
import { ApiError, rejected } from './errors.ts';
import { requestedLate } from './late.ts';
import { Needs } from './needs.ts';
import { invoiceSettings, readSettings, setInvoiceSettings } from '../documents/invoice-settings.ts';
import { ratesConfigured } from './rates.controller.ts';
import { approveSalesDrafts, changeInvoiceSettings, readInvoiceSettings, readSales, writeSalesDrafts } from './permissions.ts';
import { ledgerReads } from './reports.controller.ts';
import type { SignedInRequest } from './session.controller.ts';

function requested(body: unknown) {
  if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
  const fields = readInvoiceFields(body);
  if (!fields) throw new ApiError('bad_request');
  const { id, revision } = body as { id?: unknown; revision?: unknown };
  return { id, revision, fields };
}

function approval(body: unknown) {
  if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
  const { revision, bookOn, buyer } = (body ?? {}) as Partial<Record<'revision' | 'bookOn' | 'buyer', unknown>>;
  if (typeof revision !== 'number' || !Number.isInteger(revision)) throw new ApiError('bad_request');
  return { revision, bookOn: bookOn ?? undefined, buyer: boughtBy(buyer) };
}

function boughtBy(given: unknown): InvoiceBuyer | undefined {
  if (given === undefined || given === null) return undefined;
  if (typeof given !== 'object' || Array.isArray(given)) throw new ApiError('bad_request');
  const { email = '', addressLines = [] } = given as Partial<Record<keyof InvoiceBuyer, unknown>>;
  if (typeof email !== 'string' || !Array.isArray(addressLines) || !addressLines.every((line) => typeof line === 'string')) throw new ApiError('bad_request');
  return { email, addressLines };
}

@Controller()
export class InvoiceDraftsController {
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
    this.#database = database;
    this.#send = send;
    this.#ledger = ledger;
    this.#maxAgeDays = maxAgeDays;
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

  @Post(routes.salesDraftApprovePlan)
  @HttpCode(200)
  @Needs(approveSalesDrafts)
  async plan(@Req() request: SignedInRequest, @Param('id') id: string, @Body() body: unknown): Promise<InvoicePlan> {
    const { tenant } = request.session!;
    const { bookOn: _ignored, ...asked } = approval(body);
    const { lockedThrough } = await requestedLate(this.#database, this.#ledger, tenant, undefined);
    const planned = await planInvoice(this.#database, tenant, { id, ...asked }, { maxAgeDays: this.#maxAgeDays, lockedThrough });
    if ('stale' in planned) throw new ApiError(planned.stale === 'unknown' ? 'not_found' : 'conflict');
    if ('refused' in planned) throw rejected(planned);
    return planned;
  }

  @Post(routes.salesDraftApprove)
  @HttpCode(200)
  @Needs(approveSalesDrafts)
  async approve(@Req() request: SignedInRequest, @Param('id') id: string, @Body() body: unknown): Promise<InvoiceApproved> {
    const { bookOn, ...asked } = approval(body);
    const { tenant } = request.session!;
    const late = await requestedLate(this.#database, this.#ledger, tenant, bookOn);
    const approved = await approveInvoice(this.#database, this.#send, tenant, { id, ...asked, ...late }, { ...context(request), maxAgeDays: this.#maxAgeDays });
    if ('stale' in approved) throw new ApiError(approved.stale === 'unknown' ? 'not_found' : 'conflict');
    if ('refused' in approved) throw rejected(approved);
    return approved;
  }

  @Get(routes.salesInvoiceSettings)
  @Needs(readInvoiceSettings)
  async settings(@Req() request: SignedInRequest): Promise<InvoiceSettings> {
    return invoiceSettings(this.#database, request.session!.tenant);
  }

  @Post(routes.salesInvoiceSettings)
  @HttpCode(200)
  @Needs(changeInvoiceSettings)
  async choose(@Req() request: SignedInRequest, @Body() body: unknown): Promise<InvoiceSettings> {
    const given = readSettings(body);
    if ('refused' in given) throw rejected(given);
    return setInvoiceSettings(this.#database, request.session!.tenant, given, context(request));
  }

  @Post(routes.salesDraftDiscard)
  @HttpCode(200)
  @Needs(writeSalesDrafts)
  async discard(@Req() request: SignedInRequest, @Param('id') id: string): Promise<object> {
    if (!(await discardInvoiceDraft(this.#database, request.session!.tenant, id, context(request)))) throw new ApiError('not_found');
    return {};
  }
}
