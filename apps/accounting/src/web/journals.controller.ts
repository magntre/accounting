import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { routes, type JournalList } from '../../../../libs/api/src/routes.ts';
import { pageJournals, readJournals } from '../books/journal.ts';
import { Database, isTenant as isUuid } from '../database/database.ts';
import { ApiError } from './errors.ts';
import { Needs } from './needs.ts';
import { readPostedJournals } from './permissions.ts';
import type { SignedInRequest } from './session.controller.ts';

@Controller()
export class JournalsController {
  #database: Database;

  constructor(@Inject(Database) database: Database) {
    this.#database = database;
  }

  @Get(routes.journals)
  @Needs(readPostedJournals)
  async list(@Req() request: SignedInRequest, @Query('before') before?: unknown): Promise<JournalList> {
    if (before !== undefined && (typeof before !== 'string' || !isUuid(before))) throw new ApiError('bad_request');
    const journals = await readJournals(this.#database, request.session!.tenant, { before });
    return { journals, next: journals.length < pageJournals ? null : journals.at(-1)!.id };
  }
}
