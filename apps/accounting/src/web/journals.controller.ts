import { Body, Controller, Get, HttpCode, Inject, Logger, Param, Post, Query, Req } from '@nestjs/common';
import { routes, type JournalChoices, type JournalDetail, type JournalList, type JournalPlan, type JournalSaved, type JournalUndoPlan } from '../../../../libs/api/src/routes.ts';
import { journalChoices, journalDetail, pageJournals, readJournals } from '../books/journal.ts';
import { lateFor } from '../books/late.ts';
import { planJournal, planUndo, submitJournal, undoJournal } from '../books/submit-journal.ts';
import type { Send } from '../books/submit-opening.ts';
import { isDate } from '../dates.ts';
import type { Reads } from '../reports/trial-balance.ts';
import { Database, isTenant as isUuid } from '../database/database.ts';
import { flag, sendPending } from './books.controller.ts';
import { ApiError, rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { bookJournals, readPostedJournals, undoJournals } from './permissions.ts';
import { ledgerReads } from './reports.controller.ts';
import type { SignedInRequest } from './session.controller.ts';
import { ledgerFailure } from './report-queries.ts';

const caller = ({ session }: SignedInRequest) => ({ tenant: session!.tenant, user: session!.user, now: new Date() });

function json(body: unknown): unknown {
  if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
  return body;
}

function day(value: unknown): string | undefined {
  if (value !== undefined && (typeof value !== 'string' || !isDate(value))) throw new ApiError('bad_request');
  return value;
}

@Controller()
export class JournalsController {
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

  #late({ session }: SignedInRequest, bookOn: unknown) {
    const reader = { database: this.#database, ledger: this.#ledger };
    const warn = (line: string) => new Logger(JournalsController.name).warn(`tenant ${session!.tenant}: ${line}`);
    return lateFor(reader, session!.tenant, day(bookOn), warn).catch((error: unknown) => {
      throw ledgerFailure(error);
    });
  }

  @Get(routes.journals)
  @Needs(readPostedJournals)
  async list(@Req() request: SignedInRequest, @Query('before') before?: unknown): Promise<JournalList> {
    if (before !== undefined && (typeof before !== 'string' || !isUuid(before))) throw new ApiError('bad_request');
    const journals = await readJournals(this.#database, request.session!.tenant, { before });
    return { journals, next: journals.length < pageJournals ? null : journals.at(-1)!.id };
  }

  @Get(routes.journalChoices)
  @Needs(readPostedJournals)
  async choices(@Req() request: SignedInRequest, @Query('date') date?: unknown): Promise<JournalChoices> {
    if (date !== undefined && (typeof date !== 'string' || !isDate(date))) throw new ApiError('bad_request');
    const found = await journalChoices(this.#database, request.session!.tenant, date, new Date());
    if ('refused' in found) throw rejected(found);
    return found;
  }

  @Get(routes.journal)
  @Needs(readPostedJournals)
  async one(@Req() request: SignedInRequest, @Param('id') id: string): Promise<JournalDetail> {
    const found = isUuid(id.toLowerCase()) ? await journalDetail(this.#database, request.session!.tenant, id.toLowerCase()) : undefined;
    if (!found) throw new ApiError('not_found');
    return found;
  }

  @Post(routes.journals)
  @HttpCode(200)
  @Needs(bookJournals)
  async book(
    @Req() request: SignedInRequest,
    @Query() query: Record<string, unknown>,
    @Body() body: unknown,
  ): Promise<JournalSaved | JournalPlan> {
    const late = await this.#late(request, query.bookOn);
    const booked = flag(query.dryRun)
      ? await planJournal(this.#database, caller(request), json(body), late)
      : await submitJournal(this.#database, this.#send, caller(request), json(body), late);
    if ('refused' in booked) throw rejected(booked);
    return booked;
  }

  @Post(routes.journalUndo)
  @HttpCode(200)
  @Needs(undoJournals)
  async undo(
    @Req() request: SignedInRequest,
    @Query() query: Record<string, unknown>,
    @Param('id') id: string,
  ): Promise<JournalSaved | JournalUndoPlan> {
    const late = await this.#late(request, query.bookOn);
    const undone = flag(query.dryRun)
      ? await planUndo(this.#database, request.session!.tenant, id, late)
      : await undoJournal(this.#database, this.#send, caller(request), id, late);
    if (!undone) throw new ApiError('not_found');
    if ('refused' in undone) throw rejected(undone);
    return undone;
  }
}
