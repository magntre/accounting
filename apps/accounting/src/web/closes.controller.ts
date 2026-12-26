import { Body, Controller, Get, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { routes, type BooksClosed, type BooksClosePlan, type BooksCloses } from '../../../../libs/api/src/routes.ts';
import { checkCode } from '../../../../libs/signin/src/authenticator.ts';
import type { Keys } from '../../../../libs/signin/src/seal.ts';
import { closeBooks, closePlan, booksCloses, reopenBooks } from '../books/close.ts';
import { Database } from '../database/database.ts';
import { isDate } from '../dates.ts';
import { authenticatorKeys, because, required, turnedDown } from './authenticator.controller.ts';
import { ApiError, rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { closeTheBooks, readCloses } from './permissions.ts';
import type { SignedInRequest } from './session.controller.ts';

function day(body: unknown): string {
  const { through } = (body ?? {}) as { through?: unknown };
  if (typeof through !== 'string' || !isDate(through)) throw new ApiError('bad_request');
  return through;
}

function dayOrNone(body: unknown): string {
  const { through } = (body ?? {}) as { through?: unknown };
  return through === null ? '' : day(body);
}

@Controller()
export class ClosesController {
  #database: Database;
  #keys: Keys | null;

  constructor(@Inject(Database) database: Database, @Inject(authenticatorKeys) keys: Keys | null) {
    this.#database = database;
    this.#keys = keys;
  }

  async #proven(request: SignedInRequest, body: unknown): Promise<void> {
    const code = required(body);
    if (!this.#keys) throw because('authenticator_not_set_up');
    const proven = await checkCode(this.#database, this.#keys, request.session!, { code, act: 'close' }, new Date());
    if (proven !== 'accepted') throw turnedDown(proven);
  }

  async #change(request: SignedInRequest, body: unknown, through: string, change: typeof closeBooks): Promise<BooksClosed> {
    await this.#proven(request, body);
    const { tenant, user } = request.session!;
    const done = await change(this.#database, tenant, { through, user, now: new Date() });
    if ('refused' in done) throw rejected(done);
    return { closedThrough: done.closedThrough || null };
  }

  @Get(routes.closes)
  @Needs(readCloses)
  list(@Req() request: SignedInRequest): Promise<BooksCloses> {
    return booksCloses(this.#database, request.session!.tenant, new Date());
  }

  @Post(routes.closePlan)
  @HttpCode(200)
  @Needs(closeTheBooks)
  async plan(@Req() request: SignedInRequest, @Body() body: unknown): Promise<BooksClosePlan> {
    const planned = await closePlan(this.#database, request.session!.tenant, day(body), new Date());
    if ('refused' in planned) throw rejected(planned);
    return planned;
  }

  @Post(routes.closes)
  @HttpCode(200)
  @Needs(closeTheBooks)
  close(@Req() request: SignedInRequest, @Body() body: unknown): Promise<BooksClosed> {
    return this.#change(request, body, day(body), closeBooks);
  }

  @Post(routes.closeReopen)
  @HttpCode(200)
  @Needs(closeTheBooks)
  reopen(@Req() request: SignedInRequest, @Body() body: unknown): Promise<BooksClosed> {
    return this.#change(request, body, dayOrNone(body), reopenBooks);
  }
}
