import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { routes, type MenuFigures, type RefusedBookings, type RefusedBrief } from '../../../../libs/api/src/routes.ts';
import type { Send } from '../books/submit-opening.ts';
import { Database, isTenant as isUuid } from '../database/database.ts';
import type { Credited } from '../documents/credits.ts';
import { bookBillAgain, bookCreditAgain, bookInvoiceAgain, bookJournalAgain, bookPayRunAgain, bookPaymentAgain, bookRoundingAgain, markDealt } from '../menu/again.ts';
import type { Reads } from '../reports/trial-balance.ts';
import { menuFigures } from '../menu/figures.ts';
import { briefRefused, listRefused } from '../menu/refused.ts';
import { sendPending } from './books.controller.ts';
import { ApiError, rejected } from './errors.ts';
import { requestedLate } from './late.ts';
import type { RateSettings } from '../fx/settings.ts';
import { ratesConfigured } from './rates.controller.ts';
import { Needs } from './needs.ts';
import { input, Offered } from './offered.ts';
import { bookPayRuns, allowed, approveDrafts, approveSalesDrafts, bookJournals, fileTaxReturns, markRefusedDealt, readMenu, readPostings, releaseHeldInvoice, writeBillCredits, writeCredits } from './permissions.ts';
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

  @Get(routes.refusedBrief)
  @Needs(readPostings)
  @Offered({
    tool: 'list_refused_bookings',
    description: 'Bookings the ledger did not take, or holds differently: what kind, date, amounts, why and what a person does. They are not in the reports. The oldest 100 are listed, total says how many there are. State is refused or conflicted. Amounts are in minor units; decimals says how many a currency has, null if unknown.',
    input: input(),
  })
  async refusedBrief(@Req() request: SignedInRequest): Promise<RefusedBrief> {
    const { tenant } = request.session!;
    return this.#database.withTenant(tenant, (client) => briefRefused(client, tenant));
  }

  @Post(routes.refusedJournal)
  @HttpCode(200)
  @Needs(bookJournals)
  journal(@Req() request: SignedInRequest, @Param('posting') posting: string, @Query() query: Record<string, unknown>) {
    return this.#again(asked(request, posting), query.bookOn);
  }

  @Post(routes.refusedInvoice)
  @HttpCode(200)
  @Needs(approveSalesDrafts)
  async invoice(@Req() request: SignedInRequest, @Param('posting') posting: string, @Query() query: Record<string, unknown>) {
    const given = asked(request, posting);
    const late = await requestedLate(this.#database, this.#ledger, given.tenant, query.bookOn);
    return this.#done(given.tenant, await bookInvoiceAgain(this.#database, { ...given, late }));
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

  @Post(routes.refusedPayment)
  @HttpCode(200)
  @Needs(releaseHeldInvoice)
  async payment(@Req() request: SignedInRequest, @Param('posting') posting: string, @Query() query: Record<string, unknown>) {
    const given = asked(request, posting);
    const late = await requestedLate(this.#database, this.#ledger, given.tenant, query.bookOn);
    return this.#done(given.tenant, await bookPaymentAgain(this.#database, this.#maxAgeDays, { ...given, late }));
  }

  @Post(routes.refusedBill)
  @HttpCode(200)
  @Needs(approveDrafts)
  async bill(@Req() request: SignedInRequest, @Param('posting') posting: string, @Query() query: Record<string, unknown>) {
    const given = asked(request, posting);
    const late = await requestedLate(this.#database, this.#ledger, given.tenant, query.bookOn);
    return this.#done(given.tenant, await bookBillAgain(this.#database, { ...given, late }));
  }

  @Post(routes.refusedRounding)
  @HttpCode(200)
  @Needs(fileTaxReturns)
  async rounding(@Req() request: SignedInRequest, @Param('posting') posting: string, @Query() query: Record<string, unknown>) {
    const given = asked(request, posting);
    const late = await requestedLate(this.#database, this.#ledger, given.tenant, query.bookOn);
    return this.#done(given.tenant, await bookRoundingAgain(this.#database, { ...given, late }));
  }

  @Post(routes.refusedPayRun)
  @HttpCode(200)
  @Needs(bookPayRuns)
  async payRun(@Req() request: SignedInRequest, @Param('posting') posting: string, @Query() query: Record<string, unknown>) {
    const given = asked(request, posting);
    const late = await requestedLate(this.#database, this.#ledger, given.tenant, query.bookOn);
    return this.#done(given.tenant, await bookPayRunAgain(this.#database, { ...given, late }));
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
    return this.#done(given.tenant, done);
  }

  async #done(tenant: string, done: Awaited<ReturnType<typeof bookJournalAgain>>): Promise<object> {
    if (done === undefined) throw new ApiError('not_found');
    if (typeof done !== 'string') throw rejected(done);
    await this.#send?.(tenant);
    return {};
  }
}
