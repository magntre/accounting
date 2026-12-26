import { Readable } from 'node:stream';
import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Req, Res, StreamableFile } from '@nestjs/common';
import { fileNameHeader, routes, type FileAdded, type FileStorage, type LineFiles } from '../../../../libs/api/src/routes.ts';
import { Database } from '../database/database.ts';
import { addFile, attachFile, detachFile, fileParts, findFile, linkedFiles, usedBytes, type Target } from '../files/store.ts';
import { file } from './books.controller.ts';
import { ApiError } from './errors.ts';
import { Needs } from './needs.ts';
import { addLineFiles, readFiles, removeLineFiles } from './permissions.ts';
import { noteFailure, type Response } from './response.ts';
import type { SignedInRequest } from './session.controller.ts';
import { fileRefused, leavePlace, TakesFile } from './uploads.ts';

export const fileQuota = Symbol('file quota');

const nearly = 0.8;

const onLine = (id: string): Target => ({ kind: 'bank_line', id });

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

  async #linked(tenant: string, line: string) {
    const files = await linkedFiles(this.#database, tenant, onLine(line));
    if (!files) throw new ApiError('not_found');
    return files;
  }

  @Get(routes.bankLineFiles)
  @Needs(readFiles)
  async list(@Req() request: SignedInRequest, @Param('line') line: string): Promise<LineFiles> {
    const { tenant } = request.session!;
    return { files: await this.#linked(tenant, line), storage: await this.#storage(tenant) };
  }

  @Post(routes.bankLineFiles)
  @HttpCode(200)
  @Needs(addLineFiles)
  @TakesFile()
  async add(
    @Req() request: SignedInRequest,
    @Param('line') line: string,
    @Headers(fileNameHeader) header: unknown,
    @Body() body: unknown,
  ): Promise<FileAdded> {
    try {
      const { tenant, user } = request.session!;
      const context = { by: { user }, now: new Date() };
      const given = { name: named(header), content: file(body) };
      await this.#linked(tenant, line);
      const added = await addFile(this.#database, tenant, given, this.#quota, context);
      if ('refused' in added) throw fileRefused(added.refused);
      const attached = await attachFile(this.#database, tenant, added.id, onLine(line), context);
      if ('refused' in attached) throw new ApiError('not_found');
      return { id: added.id, added: added.added, storage: await this.#storage(tenant) };
    } finally {
      leavePlace(request);
    }
  }

  @Post(routes.bankLineFileRemove)
  @HttpCode(200)
  @Needs(removeLineFiles)
  async remove(@Req() request: SignedInRequest, @Param('line') line: string, @Param('file') id: string): Promise<object> {
    const { tenant, user } = request.session!;
    if (!(await this.#linked(tenant, line)).some((found) => found.id === id)) throw new ApiError('not_found');
    await detachFile(this.#database, tenant, id, onLine(line), { by: { user }, now: new Date() });
    return {};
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
