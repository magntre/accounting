import { Body, Controller, Get, HttpCode, Inject, Post, Query, Req } from '@nestjs/common';
import { routes, type OpeningCorrection, type OpeningCorrectionPlan } from '../../../../libs/api/src/routes.ts';
import { checkCode } from '../../../../libs/signin/src/authenticator.ts';
import type { Keys } from '../../../../libs/signin/src/seal.ts';
import { correctable, judgeReason, planCorrection, saveCorrection, type Asked } from '../books/opening-correction.ts';
import type { Send } from '../books/submit-opening.ts';
import { Database } from '../database/database.ts';
import type { Reads } from '../reports/trial-balance.ts';
import { authenticatorKeys, because, required, turnedDown } from './authenticator.controller.ts';
import { flag, sendPending } from './books.controller.ts';
import { ApiError, rejected } from './errors.ts';
import { ledgerReads, requestedLate } from './late.ts';
import { Needs } from './needs.ts';
import { bookOpening } from './permissions.ts';
import type { SignedInRequest } from './session.controller.ts';

export function askedCorrection(body: unknown): { date: string; bytes: Buffer; replaces: string; reason: unknown } {
  const { date, csv, replaces = '', reason } = (body ?? {}) as Record<string, unknown>;
  if (typeof date !== 'string' || typeof csv !== 'string' || typeof replaces !== 'string') {
    throw new ApiError('bad_request');
  }
  return { date, bytes: Buffer.from(csv), replaces, reason };
}

@Controller()
export class OpeningCorrectionController {
  #database: Database;
  #send: Send | null;
  #ledger: Reads | null;
  #keys: Keys | null;

  constructor(
    @Inject(Database) database: Database,
    @Inject(sendPending) send: Send | null,
    @Inject(ledgerReads) ledger: Reads | null,
    @Inject(authenticatorKeys) keys: Keys | null,
  ) {
    this.#database = database;
    this.#send = send;
    this.#ledger = ledger;
    this.#keys = keys;
  }

  #late(tenant: string) {
    return requestedLate(this.#database, this.#ledger, tenant, undefined);
  }

  @Get(routes.openingCorrection)
  @Needs(bookOpening)
  async show(@Req() request: SignedInRequest): Promise<OpeningCorrection> {
    const { tenant } = request.session!;
    const found = await correctable(this.#database, tenant, await this.#late(tenant));
    if ('refused' in found) throw rejected(found);
    return found;
  }

  @Post(routes.openingCorrection)
  @HttpCode(200)
  @Needs(bookOpening)
  async correct(
    @Req() request: SignedInRequest,
    @Query() query: Record<string, unknown>,
    @Body() body: unknown,
  ): Promise<OpeningCorrectionPlan | { key: string }> {
    const { tenant, user } = request.session!;
    const { date, bytes, replaces, reason: given } = askedCorrection(body);
    const asked = async (): Promise<Asked> => ({ date, bytes, now: new Date(), late: await this.#late(tenant) });
    if (flag(query.dryRun)) {
      const planned = await planCorrection(this.#database, tenant, await asked());
      if ('refused' in planned) throw rejected(planned);
      return planned;
    }
    const reason = judgeReason(given);
    if (typeof reason !== 'string') throw rejected(reason);
    if (!replaces) throw new ApiError('bad_request');
    const code = required(body);
    if (!this.#keys) throw because('authenticator_not_set_up');
    const proven = await checkCode(this.#database, this.#keys, request.session!, { code, act: 'opening' }, new Date());
    if (proven !== 'accepted') throw turnedDown(proven);
    const done = await saveCorrection(this.#database, tenant, { ...(await asked()), replaces, reason, user });
    if (typeof done !== 'string') throw rejected(done);
    await this.#send?.(tenant);
    return { key: done };
  }
}
