import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { routes, type BillRepeat, type BillRepeatList } from '../../../../libs/api/src/routes.ts';
import { Database, isTenant as isUuid } from '../database/database.ts';
import { listRepeats, readRepeat, setRepeat, stopRepeat, type Outcome } from '../documents/repeats.ts';
import { refused } from '../refusal.ts';
import { context } from './drafts.controller.ts';
import { ApiError, rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { readPurchases, writeDrafts } from './permissions.ts';
import type { SignedInRequest } from './session.controller.ts';

function requested(body: unknown) {
  if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
  const fields = readRepeat(body);
  if (!fields) throw new ApiError('bad_request');
  const { id, revision, past } = body as { id?: unknown; revision?: unknown; past?: unknown };
  if (past !== undefined && typeof past !== 'boolean') throw new ApiError('bad_request');
  return { id, revision, past, fields };
}

function stored(result: Outcome): BillRepeat {
  if ('repeat' in result) return result.repeat;
  if (result.refused === 'no_books') throw rejected(refused({ code: 'no_books', message: 'there are no books' }));
  if (!('drafts' in result)) throw new ApiError('conflict');
  const code = result.refused === 'past' ? 'repeat_past' : 'repeat_too_far';
  throw rejected(refused({ code, message: 'drafts are due already', value: String(result.drafts) }));
}

@Controller()
export class RepeatsController {
  #database: Database;

  constructor(@Inject(Database) database: Database) {
    this.#database = database;
  }

  @Get(routes.purchaseRepeats)
  @Needs(readPurchases)
  async list(@Req() request: SignedInRequest): Promise<BillRepeatList> {
    return { repeats: await listRepeats(this.#database, request.session!.tenant) };
  }

  @Post(routes.purchaseRepeats)
  @HttpCode(200)
  @Needs(writeDrafts)
  async create(@Req() request: SignedInRequest, @Body() body: unknown): Promise<BillRepeat> {
    const { id, past, fields } = requested(body);
    if (typeof id !== 'string' || !isUuid(id)) throw new ApiError('bad_request');
    return stored(await setRepeat(this.#database, request.session!.tenant, { id, past }, fields, context(request)));
  }

  @Post(routes.purchaseRepeat)
  @HttpCode(200)
  @Needs(writeDrafts)
  async change(@Req() request: SignedInRequest, @Param('id') id: string, @Body() body: unknown): Promise<BillRepeat> {
    const { revision, past, fields } = requested(body);
    if (past !== undefined || !isUuid(id) || typeof revision !== 'number' || !Number.isInteger(revision)) throw new ApiError('bad_request');
    return stored(await setRepeat(this.#database, request.session!.tenant, { id, revision }, fields, context(request)));
  }

  @Post(routes.purchaseRepeatStop)
  @HttpCode(200)
  @Needs(writeDrafts)
  async stop(@Req() request: SignedInRequest, @Param('id') id: string): Promise<object> {
    if (!(await stopRepeat(this.#database, request.session!.tenant, id, context(request)))) throw new ApiError('not_found');
    return {};
  }
}
