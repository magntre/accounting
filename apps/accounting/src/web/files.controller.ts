import { Readable } from 'node:stream';
import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Req, Res, StreamableFile } from '@nestjs/common';
import { fileNameHeader, routes, type FileAdded, type FileStorage, type LineFiles, type WaitingReceipts } from '../../../../libs/api/src/routes.ts';
import { Database } from '../database/database.ts';
import { addFile, detachFile, fileParts, findFile, keepReceipt, linkedFiles, usedBytes, useReceipt, waitingReceipts, type Target } from '../files/store.ts';
import { file } from './books.controller.ts';
import { ApiError } from './errors.ts';
import { Needs } from './needs.ts';
import { addDocumentFiles, addLineFiles, allowed, readFiles, readPurchases, removeDocumentFiles, removeLineFiles, writeDrafts } from './permissions.ts';
import { noteFailure, type Response } from './response.ts';
import type { SignedInRequest } from './session.controller.ts';
import { fileRefused, leavePlace, TakesFile } from './uploads.ts';

export const fileQuota = Symbol('file quota');

const nearly = 0.8;

const onLine = (id: string): Target => ({ kind: 'bank_line', id });
const onDraft = (id: string): Target => ({ kind: 'draft', id });
const onInvoice = (id: string): Target => ({ kind: 'invoice', id });
const onBill = (id: string): Target => ({ kind: 'bill', id });

function named(header: unknown): string {
  try {
    return decodeURIComponent(typeof header === 'string' ? header : '');
  } catch {
    throw new ApiError('bad_request');
  }
}

export function disposition(name: string): string {
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (mark) => `%${mark.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename*=UTF-8''${encoded}`;
}

@Controller()
export class FilesController {
  #database: Database;
  #quota: number;

  constructor(@Inject(Database) database: Database, @Inject(fileQuota) quota: number) {
    this.#database = database;
    this.#quota = quota;
  }

  async #storage(tenant: string): Promise<FileStorage> {
    const used = await usedBytes(this.#database, tenant);
    return { usedBytes: used, quotaBytes: this.#quota, nearlyFull: used >= this.#quota * nearly };
  }

  async #linked(tenant: string, target: Target) {
    const files = await linkedFiles(this.#database, tenant, target);
    if (!files) throw new ApiError('not_found');
    return files;
  }

  async #list(tenant: string, target: Target): Promise<LineFiles> {
    return { files: await this.#linked(tenant, target), storage: await this.#storage(tenant) };
  }

  async #add(request: SignedInRequest, target: Target, header: unknown, body: unknown): Promise<FileAdded> {
    try {
      const { tenant, user, role } = request.session!;
      const context = { by: { user }, now: new Date() };
      const given = { name: named(header), content: file(body) };
      await this.#linked(tenant, target);
      const added = await addFile(this.#database, tenant, given, this.#quota, context, target);
      if ('refused' in added) throw added.refused === 'unknown_target' ? new ApiError('not_found') : fileRefused(added.refused);
      return { id: added.id, added: added.added, ...(added.on && allowed(role, readFiles) && { on: added.on }), storage: await this.#storage(tenant) };
    } finally {
      leavePlace(request);
    }
  }

  async #remove(request: SignedInRequest, target: Target, id: string): Promise<object> {
    const { tenant, user } = request.session!;
    if (!(await this.#linked(tenant, target)).some((found) => found.id === id)) throw new ApiError('not_found');
    await detachFile(this.#database, tenant, id, target, { by: { user }, now: new Date() });
    return {};
  }

  @Get(routes.waitingReceipts)
  @Needs(readFiles)
  receipts(@Req() request: SignedInRequest): Promise<WaitingReceipts> {
    const { tenant, role } = request.session!;
    if (!allowed(role, readPurchases)) throw new ApiError('forbidden');
    return waitingReceipts(this.#database, tenant);
  }

  @Post(routes.bankLineReceipts)
  @HttpCode(200)
  @Needs(addLineFiles)
  async useReceipt(@Req() request: SignedInRequest, @Param('line') line: string, @Body() body: unknown): Promise<object> {
    const { tenant, user, role } = request.session!;
    if (!allowed(role, writeDrafts)) throw new ApiError('forbidden');
    if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
    const draft = (body as { draft?: unknown } | null | undefined)?.draft;
    if (typeof draft !== 'string') throw new ApiError('bad_request');
    const done = await useReceipt(this.#database, tenant, draft, line, { by: { user }, now: new Date() });
    if (done !== 'used') throw new ApiError(done === 'unknown_target' ? 'not_found' : 'conflict');
    return {};
  }

  @Get(routes.bankLineFiles)
  @Needs(readFiles)
  list(@Req() request: SignedInRequest, @Param('line') line: string): Promise<LineFiles> {
    return this.#list(request.session!.tenant, onLine(line));
  }

  @Post(routes.bankLineFiles)
  @HttpCode(200)
  @Needs(addLineFiles)
  @TakesFile()
  add(@Req() request: SignedInRequest, @Param('line') line: string, @Headers(fileNameHeader) header: unknown, @Body() body: unknown): Promise<FileAdded> {
    return this.#add(request, onLine(line), header, body);
  }

  @Post(routes.bankLineFileRemove)
  @HttpCode(200)
  @Needs(removeLineFiles)
  remove(@Req() request: SignedInRequest, @Param('line') line: string, @Param('file') id: string): Promise<object> {
    return this.#remove(request, onLine(line), id);
  }

  @Post(routes.bankLineFileKeep)
  @HttpCode(200)
  @Needs(removeLineFiles)
  async keep(@Req() request: SignedInRequest, @Param('line') line: string, @Param('file') id: string): Promise<object> {
    const { tenant, user, role } = request.session!;
    if (!allowed(role, writeDrafts)) throw new ApiError('forbidden');
    const done = await keepReceipt(this.#database, tenant, id, line, { by: { user }, now: new Date() });
    if (done !== 'kept') throw new ApiError(done === 'unknown_target' ? 'not_found' : 'conflict');
    return {};
  }

  @Get(routes.purchaseDraftFiles)
  @Needs(readFiles)
  draftFiles(@Req() request: SignedInRequest, @Param('id') draft: string): Promise<LineFiles> {
    return this.#list(request.session!.tenant, onDraft(draft));
  }

  @Post(routes.purchaseDraftFiles)
  @HttpCode(200)
  @Needs(writeDrafts)
  @TakesFile()
  addToDraft(@Req() request: SignedInRequest, @Param('id') draft: string, @Headers(fileNameHeader) header: unknown, @Body() body: unknown): Promise<FileAdded> {
    return this.#add(request, onDraft(draft), header, body);
  }

  @Post(routes.purchaseDraftFileRemove)
  @HttpCode(200)
  @Needs(writeDrafts)
  removeFromDraft(@Req() request: SignedInRequest, @Param('id') draft: string, @Param('file') id: string): Promise<object> {
    return this.#remove(request, onDraft(draft), id);
  }

  @Get(routes.salesInvoiceFiles)
  @Needs(readFiles)
  invoiceFiles(@Req() request: SignedInRequest, @Param('id') id: string): Promise<LineFiles> {
    return this.#list(request.session!.tenant, onInvoice(id));
  }

  @Post(routes.salesInvoiceFiles)
  @HttpCode(200)
  @Needs(addDocumentFiles)
  @TakesFile()
  addToInvoice(@Req() request: SignedInRequest, @Param('id') id: string, @Headers(fileNameHeader) header: unknown, @Body() body: unknown): Promise<FileAdded> {
    return this.#add(request, onInvoice(id), header, body);
  }

  @Post(routes.salesInvoiceFileRemove)
  @HttpCode(200)
  @Needs(removeDocumentFiles)
  removeFromInvoice(@Req() request: SignedInRequest, @Param('id') id: string, @Param('file') held: string): Promise<object> {
    return this.#remove(request, onInvoice(id), held);
  }

  @Get(routes.purchaseBillFiles)
  @Needs(readFiles)
  billFiles(@Req() request: SignedInRequest, @Param('id') id: string): Promise<LineFiles> {
    return this.#list(request.session!.tenant, onBill(id));
  }

  @Post(routes.purchaseBillFiles)
  @HttpCode(200)
  @Needs(addDocumentFiles)
  @TakesFile()
  addToBill(@Req() request: SignedInRequest, @Param('id') id: string, @Headers(fileNameHeader) header: unknown, @Body() body: unknown): Promise<FileAdded> {
    return this.#add(request, onBill(id), header, body);
  }

  @Post(routes.purchaseBillFileRemove)
  @HttpCode(200)
  @Needs(removeDocumentFiles)
  removeFromBill(@Req() request: SignedInRequest, @Param('id') id: string, @Param('file') held: string): Promise<object> {
    return this.#remove(request, onBill(id), held);
  }

  @Get(routes.fileContent)
  @Needs(readFiles)
  async content(
    @Req() request: SignedInRequest,
    @Param('id') id: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const { tenant } = request.session!;
    const found = await findFile(this.#database, tenant, id);
    if (!found) throw new ApiError('not_found');
    response.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; sandbox");
    const parts = Readable.from(fileParts(this.#database, tenant, id, found.bytes), { objectMode: false });
    const sent = new StreamableFile(parts, { type: found.type, length: found.bytes, disposition: disposition(found.name) });
    return sent.setErrorHandler((error) => {
      noteFailure(response, 'internal', error);
      response.destroy();
    });
  }
}
