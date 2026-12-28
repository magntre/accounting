import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { routes, type MenuFigures, type RefusedBookings } from '../../../../libs/api/src/routes.ts';
import type { Send } from '../books/submit-opening.ts';
import { Database, isTenant as isUuid } from '../database/database.ts';
import type { Credited } from '../documents/credits.ts';
import { bookCreditAgain, bookJournalAgain, markDealt } from '../menu/again.ts';
import type { Reads } from '../reports/trial-balance.ts';
import { menuFigures } from '../menu/figures.ts';
import { listRefused } from '../menu/refused.ts';
import { sendPending } from './books.controller.ts';
import { ApiError, rejected } from './errors.ts';
import { requestedLate } from './late.ts';
import { Needs } from './needs.ts';
import { allowed, bookJournals, markRefusedDealt, readMenu, readPostings, writeBillCredits, writeCredits } from './permissions.ts';
import { ledgerReads } from './reports.controller.ts';
import type { SignedInRequest } from './session.controller.ts';

const mostNote = 500;

function asked({ session }: SignedInRequest, posting: string) {
  if (!isUuid(posting)) throw new ApiError('not_found');
  return { tenant: session!.tenant, user: session!.user, posting, now: new Date() };
}

function noteOf(body: unknown): string {
  const { note } = (Buffer.isBuffer(body) ? {} : (body ?? {})) as Record<string, unknown>;
  const text = typeof note === 'string' ? note.trim() : '';
  if (!text || [...text].length > mostNote) throw new ApiError('bad_request');
  return text;
}

@Controller()
export class MenuController {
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

  @Get(routes.menuFigures)
  @Needs(readMenu)
  figures(@Req() request: SignedInRequest): Promise<MenuFigures> {
    const { tenant, role } = request.session!;
    return menuFigures(this.#database, tenant, (permission) => allowed(role, permission), new Date());
  }

  @Get(routes.refusedPostings)
  @Needs(readPostings)
  async refused(@Req() request: SignedInRequest): Promise<RefusedBookings> {
    const { tenant } = request.session!;
    return this.#database.withTenant(tenant, (client) => listRefused(client, tenant));
  }

  @Post(routes.refusedJournal)
  @HttpCode(200)
  @Needs(bookJournals)
  journal(@Req() request: SignedInRequest, @Param('posting') posting: string, @Query() query: Record<string, unknown>) {
    return this.#again(asked(request, posting), query.bookOn);
  }

  @Post(routes.refusedInvoiceCredit)
  @HttpCode(200)
  @Needs(writeCredits)
  invoiceCredit(@Req() request: SignedInRequest, @Param('posting') posting: string, @Query() query: Record<string, unknown>) {
    return this.#again(asked(request, posting), query.bookOn, 'invoice');
  }

  @Post(routes.refusedBillCredit)
  @HttpCode(200)
  @Needs(writeBillCredits)
  billCredit(@Req() request: SignedInRequest, @Param('posting') posting: string, @Query() query: Record<string, unknown>) {
    return this.#again(asked(request, posting), query.bookOn, 'bill');
  }

  @Post(routes.refusedDealt)
  @HttpCode(200)
  @Needs(markRefusedDealt)
  async dealt(@Req() request: SignedInRequest, @Param('posting') posting: string, @Body() body: unknown): Promise<object> {
    const done = await markDealt(this.#database, { ...asked(request, posting), note: noteOf(body) });
    if (typeof done !== 'string') throw rejected(done);
    return {};
  }

  async #again(given: ReturnType<typeof asked>, bookOn: unknown, of?: Credited): Promise<object> {
    const late = await requestedLate(this.#database, this.#ledger, given.tenant, bookOn);
    const done = of
      ? await bookCreditAgain(this.#database, of, { ...given, late })
      : await bookJournalAgain(this.#database, { ...given, late });
    if (done === undefined) throw new ApiError('not_found');
    if (typeof done !== 'string') throw rejected(done);
    await this.#send?.(given.tenant);
    return {};
  }
}
