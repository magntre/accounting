import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { routes, type JournalList, type JournalPlan, type JournalSaved } from '../../../../libs/api/src/routes.ts';
import { pageJournals, readJournals } from '../books/journal.ts';
import { planJournal, submitJournal, undoJournal } from '../books/submit-journal.ts';
import type { Send } from '../books/submit-opening.ts';
import { Database, isTenant as isUuid } from '../database/database.ts';
import { flag, sendPending } from './books.controller.ts';
import { ApiError, rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { bookJournals, readPostedJournals, undoJournals } from './permissions.ts';
import type { SignedInRequest } from './session.controller.ts';

const caller = ({ session }: SignedInRequest) => ({ tenant: session!.tenant, user: session!.user, now: new Date() });

function json(body: unknown): unknown {
  if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
  return body;
}

@Controller()
export class JournalsController {
  #database: Database;

  #send: Send | null;

  constructor(@Inject(Database) database: Database, @Inject(sendPending) send: Send | null) {
    this.#database = database;
    this.#send = send;
  }

  @Get(routes.journals)
  @Needs(readPostedJournals)
  async list(@Req() request: SignedInRequest, @Query('before') before?: unknown): Promise<JournalList> {
    if (before !== undefined && (typeof before !== 'string' || !isUuid(before))) throw new ApiError('bad_request');
    const journals = await readJournals(this.#database, request.session!.tenant, { before });
    return { journals, next: journals.length < pageJournals ? null : journals.at(-1)!.id };
  }

  @Post(routes.journals)
  @HttpCode(200)
  @Needs(bookJournals)
  async book(
    @Req() request: SignedInRequest,
    @Query() query: Record<string, unknown>,
    @Body() body: unknown,
  ): Promise<JournalSaved | JournalPlan> {
    const booked = flag(query.dryRun)
      ? await planJournal(this.#database, caller(request), json(body))
      : await submitJournal(this.#database, this.#send, caller(request), json(body));
    if ('refused' in booked) throw rejected(booked);
    return booked;
  }

  @Post(routes.journalUndo)
  @HttpCode(200)
  @Needs(undoJournals)
  async undo(@Req() request: SignedInRequest, @Param('id') id: string): Promise<JournalSaved> {
    const undone = await undoJournal(this.#database, this.#send, caller(request), id);
    if (!undone) throw new ApiError('not_found');
    if ('refused' in undone) throw rejected(undone);
    return undone;
  }
}
