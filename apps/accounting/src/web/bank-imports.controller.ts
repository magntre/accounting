import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { routes, type BankUploadRemoved, type BankUploads, type LineExclusion } from '../../../../libs/api/src/routes.ts';
import { bankAccounts } from '../bank/accounts.ts';
import { markLine, removeUpload } from '../bank/lines.ts';
import { bankUploadList } from '../bank/uploads.ts';
import { Database, isTenant as isUuid } from '../database/database.ts';
import { ApiError, rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { excludeBankLines, readBank, removeBankFiles } from './permissions.ts';
import type { SignedInRequest } from './session.controller.ts';

@Controller()
export class BankImportsController {
  #database: Database;

  constructor(@Inject(Database) database: Database) {
    this.#database = database;
  }

  @Get(routes.bankUploads)
  @Needs(readBank)
  async uploads(
    @Req() request: SignedInRequest,
    @Param('id') id: string,
    @Query('before') before: unknown,
  ): Promise<BankUploads> {
    const { tenant } = request.session!;
    if (before !== undefined && (typeof before !== 'string' || !isUuid(before))) throw new ApiError('bad_request');
    if (!(await bankAccounts(this.#database, tenant)).some((account) => account.id === id)) {
      throw new ApiError('not_found');
    }
    return bankUploadList(this.#database, tenant, id, before);
  }

  @Post(routes.bankUploadRemove)
  @HttpCode(200)
  @Needs(removeBankFiles)
  async remove(@Req() request: SignedInRequest, @Param('upload') upload: string): Promise<BankUploadRemoved> {
    const { tenant, user } = request.session!;
    const removed = await removeUpload(this.#database, tenant, upload, { user });
    if (typeof removed !== 'number') throw rejected(removed);
    return { removed };
  }

  @Post(routes.bankLineExcluded)
  @HttpCode(200)
  @Needs(excludeBankLines)
  async exclude(
    @Req() request: SignedInRequest,
    @Param('line') line: string,
    @Body() body: unknown,
  ): Promise<LineExclusion> {
    const { tenant, user } = request.session!;
    const { reason } = (typeof body === 'object' && body ? body : {}) as Partial<LineExclusion>;
    if (reason !== null && typeof reason !== 'string') throw new ApiError('bad_request');
    const problem = await markLine(this.#database, tenant, line, reason, { user });
    if (problem) throw rejected(problem);
    return { reason };
  }
}
