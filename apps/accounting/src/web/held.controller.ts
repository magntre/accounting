import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import {
  routes,
  type HeldDismissed,
  type HeldInvoices,
  type HeldLeftOut,
  type HeldReleased,
  type HeldRequest,
} from '../../../../libs/api/src/routes.ts';
import { Database, isTenant as isUuid } from '../database/database.ts';
import { dayAfter } from '../dates.ts';
import type { RateSettings } from '../fx/settings.ts';
import { dismissHeld, leaveOutHeld, listHeld, releaseHeld } from '../invoices/held.ts';
import { bookLeftOut } from '../invoices/left-out.ts';
import type { Reads } from '../reports/trial-balance.ts';
import { decimalsOf } from '../money.ts';
import { ApiError, rejected } from './errors.ts';
import { laterLock } from '../books/closes.ts';
import { requestedLate } from './late.ts';
import { Needs } from './needs.ts';
import { dismissHeldInvoice, readHeld, releaseHeldInvoice } from './permissions.ts';
import { ratesConfigured } from './rates.controller.ts';
import { ledgerReads } from './reports.controller.ts';
import type { SignedInRequest } from './session.controller.ts';

function requested(body: unknown): HeldRequest {
  if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
  const { invoice, content, note } = (body ?? {}) as Partial<Record<keyof HeldRequest, unknown>>;
  if (typeof invoice !== 'string' || !/^[\x20-\x7e]{1,128}$/.test(invoice)) throw new ApiError('bad_request');
  if (typeof content !== 'string' || !/^[0-9a-f]{64}$/.test(content)) throw new ApiError('bad_request');
  if (typeof note !== 'string') throw new ApiError('bad_request');
  return { invoice, content, note };
}

@Controller()
export class HeldController {
  #database: Database;

  #maxAgeDays: number;

  #ledger: Reads | null;

  constructor(
    @Inject(Database) database: Database,
    @Inject(ratesConfigured) { maxAgeDays }: RateSettings,
    @Inject(ledgerReads) ledger: Reads | null,
  ) {
    this.#database = database;
    this.#maxAgeDays = maxAgeDays;
    this.#ledger = ledger;
  }

  @Get(routes.heldInvoices)
  @Needs(readHeld)
  async held(@Req() request: SignedInRequest, @Query('after') after: unknown): Promise<HeldInvoices> {
    if (after !== undefined && typeof after !== 'string') throw new ApiError('bad_request');
    const { tenant } = request.session!;
    const page = await listHeld(this.#database, tenant, { after });
    const closed = page.invoices.some(({ reason }) => reason === 'PERIOD_CLOSED');
    const openedOn = page.invoices.some(({ reason }) => reason === 'BEFORE_OPENING_UNMATCHED') ? page.openedOn : null;
    const { lockedThrough = '' } = closed || openedOn ? await requestedLate(this.#database, this.#ledger, tenant, undefined) : {};
    const money = (total: string | null, currency: string) => {
      const amount = total === null ? null : { amount: total, currency };
      return { total: amount, decimals: amount && decimalsOf(currency) };
    };
    return {
      openDay: closed && lockedThrough ? dayAfter(lockedThrough) : null,
      startDay: openedOn && dayAfter(laterLock(lockedThrough, openedOn)),
      invoices: page.invoices.map(({ total, currency, ...invoice }) => ({ ...invoice, ...money(total, currency) })),
      leftOut: {
        count: page.leftOut.count,
        invoices: page.leftOut.invoices.map(({ total, currency, ...invoice }) => ({ ...invoice, ...money(total, currency) })),
      },
      next: page.next,
    };
  }

  @Post(routes.heldRelease)
  @HttpCode(200)
  @Needs(releaseHeldInvoice)
  async release(@Req() request: SignedInRequest, @Body() body: unknown): Promise<HeldReleased> {
    const { tenant, user } = request.session!;
    const { invoice, content, note } = requested(body);
    const late = await requestedLate(this.#database, this.#ledger, tenant, (body as HeldRequest).bookOn);
    const by = { by: user, now: new Date() };
    const result = await releaseHeld(this.#database, tenant, invoice, content, note, by, this.#maxAgeDays, late);
    if ('refused' in result) throw rejected(result);
    if (result.outcome === 'HELD') return { outcome: 'held', reason: result.reason };
    if (result.outcome === 'STALE') return { outcome: 'stale', reason: null };
    if ('matched' in result) return { outcome: 'matched', reason: null, customer: result.matched! };
    return { outcome: 'released', reason: null };
  }

  @Post(routes.salesInvoiceLeftOutBook)
  @HttpCode(200)
  @Needs(releaseHeldInvoice)
  async bookLeftOut(
    @Req() request: SignedInRequest,
    @Param('id') id: string,
    @Query() query: Record<string, unknown>,
    @Body() body: unknown,
  ): Promise<{ booked: true }> {
    if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
    const { payment } = (body ?? {}) as { payment?: unknown };
    if (!isUuid(id) || typeof payment !== 'string' || payment.length > 400) throw new ApiError('bad_request');
    const { tenant, user } = request.session!;
    const late = await requestedLate(this.#database, this.#ledger, tenant, query.bookOn);
    const result = await bookLeftOut(this.#database, tenant, id, payment, { by: user, now: new Date() }, this.#maxAgeDays, late);
    if (result === undefined) throw new ApiError('not_found');
    if (result !== true) throw rejected(result);
    return { booked: true };
  }

  @Post(routes.heldDismiss)
  @HttpCode(200)
  @Needs(dismissHeldInvoice)
  async dismiss(@Req() request: SignedInRequest, @Body() body: unknown): Promise<HeldDismissed> {
    const { tenant, user } = request.session!;
    const { invoice, content, note } = requested(body);
    const result = await dismissHeld(this.#database, tenant, invoice, content, note, { by: user, now: new Date() });
    if (result !== true) throw rejected(result);
    return { dismissed: true };
  }

  @Post(routes.heldLeaveOut)
  @HttpCode(200)
  @Needs(dismissHeldInvoice)
  async leaveOut(@Req() request: SignedInRequest, @Body() body: unknown): Promise<HeldLeftOut> {
    const { tenant, user } = request.session!;
    const { invoice, content, note } = requested(body);
    const result = await leaveOutHeld(this.#database, tenant, invoice, content, note, { by: user, now: new Date() });
    if (result !== true) throw rejected(result);
    return { leftOut: true };
  }
}
