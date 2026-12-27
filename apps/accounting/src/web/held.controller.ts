import { Body, Controller, Get, HttpCode, Inject, Post, Query, Req } from '@nestjs/common';
import {
  routes,
  type HeldDismissed,
  type HeldInvoices,
  type HeldReleased,
  type HeldRequest,
} from '../../../../libs/api/src/routes.ts';
import { Database } from '../database/database.ts';
import { dayAfter } from '../dates.ts';
import type { RateSettings } from '../fx/settings.ts';
import { dismissHeld, listHeld, releaseHeld } from '../invoices/held.ts';
import type { Reads } from '../reports/trial-balance.ts';
import { decimalsOf } from '../money.ts';
import { ApiError, rejected } from './errors.ts';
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
    const { lockedThrough } = closed ? await requestedLate(this.#database, this.#ledger, tenant, undefined) : {};
    return {
      openDay: lockedThrough ? dayAfter(lockedThrough) : null,
      invoices: page.invoices.map(({ invoiceId, content, number, customer, date, total, currency, reason }) => {
        const money = total === null ? null : { amount: total, currency };
        return { invoiceId, content, number, customer, date, total: money, decimals: money && decimalsOf(currency), reason };
      }),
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
    return { outcome: result.outcome === 'STALE' ? 'stale' : 'released', reason: null };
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
}
