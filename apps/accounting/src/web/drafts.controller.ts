import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { routes, type BillApproved, type BillPlan, type BillDraft, type BillDraftDetail, type BillDraftList } from '../../../../libs/api/src/routes.ts';
import { Database, isTenant as isUuid } from '../database/database.ts';
import { approveDraft, planApproval } from '../documents/approve.ts';
import { changeDraft, createDraft, discardDraft, findDraft, listDrafts, readFields, type Saved } from '../documents/drafts.ts';
import { draftRepeats } from '../documents/repeats.ts';
import { readNote } from '../bank/annotation.ts';
import type { SupplyInfo } from '../bank/parts.ts';
import type { Send } from '../books/submit-opening.ts';
import type { RateSettings } from '../fx/settings.ts';
import { sendPending } from './books.controller.ts';
import { ApiError, rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { allowed, approveDrafts, readPurchases, writeDrafts } from './permissions.ts';
import { ratesConfigured } from './rates.controller.ts';
import type { SignedInRequest } from './session.controller.ts';

function requested(body: unknown) {
  if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
  const fields = readFields(body);
  if (!fields) throw new ApiError('bad_request');
  const { id, revision } = body as { id?: unknown; revision?: unknown };
  return { id, revision, fields };
}

export const context = ({ session }: SignedInRequest) => ({ by: { user: session!.user }, now: new Date() });

function saved(result: Saved): BillDraft {
  if ('draft' in result) return result.draft;
  throw new ApiError(result.refused === 'unknown' ? 'not_found' : 'conflict');
}

function approval(body: unknown) {
  if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
  const { revision, supplyInfo, anyway } = (body ?? {}) as { revision?: unknown; supplyInfo?: unknown; anyway?: unknown };
  if (typeof revision !== 'number' || !Number.isInteger(revision)) throw new ApiError('bad_request');
  if (supplyInfo !== undefined && supplyInfo !== 'held' && supplyInfo !== 'not_held') throw new ApiError('bad_request');
  return { revision, supplyInfo: supplyInfo as SupplyInfo | undefined, anyway };
}

@Controller()
export class DraftsController {
  #database: Database;

  #send: Send | null;

  #maxAgeDays: number;

  constructor(
    @Inject(Database) database: Database,
    @Inject(sendPending) send: Send | null,
    @Inject(ratesConfigured) { maxAgeDays }: RateSettings,
  ) {
    this.#database = database;
    this.#send = send;
    this.#maxAgeDays = maxAgeDays;
  }

  @Get(routes.purchaseDrafts)
  @Needs(readPurchases)
  async list(@Req() request: SignedInRequest, @Query('after') after: unknown): Promise<BillDraftList> {
    if (after !== undefined && (typeof after !== 'string' || !isUuid(after))) throw new ApiError('bad_request');
    const { tenant, role } = request.session!;
    if (after === undefined && allowed(role, writeDrafts)) await draftRepeats(this.#database, tenant, context(request));
    return listDrafts(this.#database, tenant, after);
  }

  @Get(routes.purchaseDraft)
  @Needs(readPurchases)
  async one(@Req() request: SignedInRequest, @Param('id') id: string): Promise<BillDraftDetail> {
    const found = await findDraft(this.#database, request.session!.tenant, id);
    if (!found) throw new ApiError('not_found');
    return found;
  }

  @Post(routes.purchaseDrafts)
  @HttpCode(200)
  @Needs(writeDrafts)
  async create(@Req() request: SignedInRequest, @Body() body: unknown): Promise<BillDraft> {
    const { id, fields } = requested(body);
    if (typeof id !== 'string' || !isUuid(id)) throw new ApiError('bad_request');
    return saved(await createDraft(this.#database, request.session!.tenant, id, fields, context(request)));
  }

  @Post(routes.purchaseDraft)
  @HttpCode(200)
  @Needs(writeDrafts)
  async change(@Req() request: SignedInRequest, @Param('id') id: string, @Body() body: unknown): Promise<BillDraft> {
    const { revision, fields } = requested(body);
    if (typeof revision !== 'number' || !Number.isInteger(revision)) throw new ApiError('bad_request');
    return saved(await changeDraft(this.#database, request.session!.tenant, id, revision, fields, context(request)));
  }

  @Post(routes.purchaseDraftApprovePlan)
  @HttpCode(200)
  @Needs(approveDrafts)
  async plan(@Req() request: SignedInRequest, @Param('id') id: string, @Body() body: unknown): Promise<BillPlan> {
    const planned = await planApproval(this.#database, request.session!.tenant, { id, ...approval(body) }, { maxAgeDays: this.#maxAgeDays });
    if ('stale' in planned) throw new ApiError(planned.stale === 'unknown' ? 'not_found' : 'conflict');
    if ('refused' in planned) throw rejected(planned);
    return planned;
  }

  @Post(routes.purchaseDraftApprove)
  @HttpCode(200)
  @Needs(approveDrafts)
  async approve(@Req() request: SignedInRequest, @Param('id') id: string, @Body() body: unknown): Promise<BillApproved> {
    const { anyway, ...given } = approval(body);
    const note = anyway === undefined || anyway === null ? undefined : readNote(anyway);
    if (note === null) throw new ApiError('bad_request');
    const asked = { id, ...given, anyway: note };
    const approved = await approveDraft(this.#database, this.#send, request.session!.tenant, asked, { ...context(request), maxAgeDays: this.#maxAgeDays });
    if ('stale' in approved) throw new ApiError(approved.stale === 'unknown' ? 'not_found' : 'conflict');
    if ('refused' in approved) throw rejected(approved);
    return approved;
  }

  @Post(routes.purchaseDraftDiscard)
  @HttpCode(200)
  @Needs(writeDrafts)
  async discard(@Req() request: SignedInRequest, @Param('id') id: string): Promise<object> {
    if (!(await discardDraft(this.#database, request.session!.tenant, id, context(request)))) throw new ApiError('not_found');
    return {};
  }
}
