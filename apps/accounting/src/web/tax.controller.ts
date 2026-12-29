import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import { routes, type CodingSupplyInfoHeld, type CodingSupplyInfoWithdrawn, type SupplyInfoHeld, type SupplyInfoWithdrawn, type TaxOutcomePlan, type TaxPeriodChoice, type TaxPeriodNext, type TaxPeriodRequest, type TaxRegistrationState, type TaxReturn, type TaxReturnPreview, type TaxElsewhere, type TaxReturns, type TaxReturnUntaken } from '../../../../libs/api/src/routes.ts';
import { Database } from '../database/database.ts';
import { isDate } from '../dates.ts';
import { checkCode } from '../../../../libs/signin/src/authenticator.ts';
import type { Keys } from '../../../../libs/signin/src/seal.ts';
import { roundingMoved } from '../books/late.ts';
import type { Send } from '../books/submit-opening.ts';
import { recordCodingSupplyInfo, recordSupplyInfo, withdrawCodingSupplyInfo, withdrawSupplyInfo } from '../documents/supply-info.ts';
import type { Reads } from '../reports/trial-balance.ts';
import { acceptedRounding, decideAmendment, requestAmendment, untakenDues } from '../tax/amendments.ts';
import { externalChoices, fileReturn, markExternalThrough, taxReturns } from '../tax/filing.ts';
import { taxReturnCsv } from '../tax/record-csv.ts';
import { taxReturn } from '../tax/record.ts';
import { holdingUpTo } from '../menu/refused.ts';
import { taxReturnPreview } from '../tax/returns.ts';
import { declineTax, setTax, takeBackRegistration, taxAnswer } from '../tax/settings.ts';
import { changeFilingPeriod, nextFilingPeriods, periodChoice, takeBackFilingPeriod } from '../tax/period-change.ts';
import { takeBackElsewhere } from '../tax/take-back.ts';
import { withdrawReturn } from '../tax/withdraw.ts';
import { authenticatorKeys, because, required, turnedDown } from './authenticator.controller.ts';
import { sendPending } from './books.controller.ts';
import { requestedLate } from './late.ts';
import { ledgerReads } from './reports.controller.ts';
import { ApiError, rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { allowed, declineTaxRegistration, exportTaxReturns, fileTaxReturns, readTaxRegistration, readTaxReturns, recordSupply, recordTaxRegistration } from './permissions.ts';
import { asCodingSupplyInfo, asCodingKey, wantingSupply, asFiling, asHeldOn, asReturnAsked, asReturnId, asAmendment, asDecision, asWithdrawal } from './report-queries.ts';
import { download, type Response } from './response.ts';
import type { SignedInRequest } from './session.controller.ts';

function asPeriodAsked(body: unknown): TaxPeriodRequest {
  const { filingMonths, cycleEndMonth, after, confirmed, ...unknown } = (body ?? {}) as Record<string, unknown>;
  if (Object.keys(unknown).length) throw new ApiError('bad_request', { details: [{ code: 'field' }] });
  if (typeof filingMonths !== 'string' || typeof cycleEndMonth !== 'string' || typeof after !== 'string' || typeof confirmed !== 'boolean') throw new ApiError('bad_request');
  return { filingMonths, cycleEndMonth, after, confirmed };
}

@Controller()
export class TaxController {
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

  #late({ session }: SignedInRequest, bookOn?: unknown) {
    return requestedLate(this.#database, this.#ledger, session!.tenant, bookOn);
  }

  async #moved(request: SignedInRequest, end: string, rounding: bigint) {
    if (!rounding) return {};
    const moved = await roundingMoved(this.#database, request.session!.tenant, end, await this.#late(request));
    return { ...(moved && { moved }) };
  }

  @Get(routes.taxRegistration)
  @Needs(readTaxRegistration)
  async registration(@Req() request: SignedInRequest): Promise<TaxRegistrationState> {
    const done = await taxAnswer(this.#database, request.session!.tenant);
    if ('refused' in done) throw rejected(done);
    return done;
  }

  @Post(routes.taxRegistration)
  @HttpCode(200)
  @Needs(recordTaxRegistration)
  async register(@Req() request: SignedInRequest, @Body() body: unknown): Promise<TaxRegistrationState> {
    const { tenant, user } = request.session!;
    const { from, filingMonths, cycleEndMonth, ...unknown } = (body ?? {}) as Record<string, unknown>;
    if (Object.keys(unknown).length) throw new ApiError('bad_request', { details: [{ code: 'field' }] });
    if (typeof from !== 'string' || typeof filingMonths !== 'string' || typeof cycleEndMonth !== 'string') throw new ApiError('bad_request');
    const given = { from, basis: 'payments', filingMonths, cycleEndMonth };
    const done = await setTax(this.#database, tenant, given, { by: { user }, now: new Date(), onlyFirst: true });
    if (typeof done !== 'boolean') throw rejected(done);
    return this.registration(request);
  }

  @Post(routes.taxNotRegistered)
  @HttpCode(200)
  @Needs(declineTaxRegistration)
  async decline(@Req() request: SignedInRequest): Promise<TaxRegistrationState> {
    const { tenant, user } = request.session!;
    const done = await declineTax(this.#database, tenant, { user, now: new Date() });
    if (typeof done !== 'boolean') throw rejected(done);
    return this.registration(request);
  }

  @Post(routes.taxRegistrationTakeBack)
  @HttpCode(200)
  @Needs(recordTaxRegistration)
  async takeBackRegistered(@Req() request: SignedInRequest): Promise<TaxRegistrationState> {
    const { tenant, user } = request.session!;
    const done = await takeBackRegistration(this.#database, tenant, { user, now: new Date() });
    if (done !== true) throw rejected(done);
    return this.registration(request);
  }

  @Get(routes.taxFilingPeriod)
  @Needs(readTaxRegistration)
  async periodChoices(@Req() request: SignedInRequest): Promise<TaxPeriodChoice> {
    const done = await periodChoice(this.#database, request.session!.tenant, new Date());
    if ('refused' in done) throw rejected(done);
    return done;
  }

  @Post(routes.taxFilingPeriod)
  @HttpCode(200)
  @Needs(recordTaxRegistration)
  async changePeriod(@Req() request: SignedInRequest, @Body() body: unknown): Promise<TaxRegistrationState> {
    const { tenant, user } = request.session!;
    const done = await changeFilingPeriod(this.#database, tenant, asPeriodAsked(body), { by: user, now: new Date() });
    if (done) throw rejected(done);
    return this.registration(request);
  }

  @Post(routes.taxFilingPeriodNext)
  @HttpCode(200)
  @Needs(recordTaxRegistration)
  async nextPeriods(@Req() request: SignedInRequest, @Body() body: unknown): Promise<TaxPeriodNext> {
    const done = await nextFilingPeriods(this.#database, request.session!.tenant, asPeriodAsked(body));
    if ('refused' in done) throw rejected(done);
    return done;
  }

  @Post(routes.taxFilingPeriodTakeBack)
  @HttpCode(200)
  @Needs(recordTaxRegistration)
  async takeBackPeriod(@Req() request: SignedInRequest, @Body() body: unknown): Promise<TaxRegistrationState> {
    const { tenant, user } = request.session!;
    const { from, ...unknown } = (body ?? {}) as Record<string, unknown>;
    if (Object.keys(unknown).length) throw new ApiError('bad_request', { details: [{ code: 'field' }] });
    if (typeof from !== 'string') throw new ApiError('bad_request');
    const done = await takeBackFilingPeriod(this.#database, tenant, from, { by: user, now: new Date() });
    if (done) throw rejected(done);
    return this.registration(request);
  }

  @Get(routes.taxReturns)
  @Needs(readTaxReturns)
  async list(@Req() request: SignedInRequest): Promise<TaxReturns> {
    const done = await taxReturns(this.#database, request.session!.tenant);
    if ('refused' in done) throw rejected(done);
    return done;
  }

  async #one({ session }: SignedInRequest, id: string): Promise<TaxReturn> {
    const found = await taxReturn(this.#database, session!.tenant, asReturnId(id));
    if (!found) throw new ApiError('not_found');
    return found;
  }

  @Get(routes.taxReturn)
  @Needs(readTaxReturns)
  one(@Req() request: SignedInRequest, @Param('id') id: string): Promise<TaxReturn> {
    return this.#one(request, id);
  }

  @Get(routes.taxReturnExport)
  @Needs(exportTaxReturns)
  async exportOne(
    @Req() request: SignedInRequest,
    @Param('id') id: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<string> {
    const found = await this.#one(request, id);
    return download(response, `tax-return-${found.period.end}.csv`, taxReturnCsv(found));
  }

  @Get(routes.taxElsewhere)
  @Needs(readTaxReturns)
  async elsewhere(@Req() request: SignedInRequest): Promise<TaxElsewhere> {
    const done = await externalChoices(this.#database, request.session!.tenant, new Date());
    if ('refused' in done) throw rejected(done);
    return done;
  }

  @Post(routes.taxElsewhere)
  @HttpCode(200)
  @Needs(fileTaxReturns)
  async recordElsewhere(@Req() request: SignedInRequest, @Body() body: unknown): Promise<TaxReturns> {
    const { tenant, user } = request.session!;
    const { through } = (body ?? {}) as Record<string, unknown>;
    if (typeof through !== 'string' || !isDate(through)) throw new ApiError('bad_request');
    const done = await markExternalThrough(this.#database, tenant, through, { by: { user }, now: new Date() });
    if ('refused' in done) throw rejected(done);
    return this.list(request);
  }

  @Post(routes.taxElsewhereTakeBack)
  @HttpCode(200)
  @Needs(fileTaxReturns)
  async takeBackRecorded(@Req() request: SignedInRequest, @Body() body: unknown): Promise<TaxReturns> {
    const { tenant, user } = request.session!;
    const { from } = (body ?? {}) as Record<string, unknown>;
    if (typeof from !== 'string' || !isDate(from)) throw new ApiError('bad_request');
    const done = await takeBackElsewhere(this.#database, tenant, from, { by: { user }, now: new Date() });
    if ('refused' in done) throw rejected(done);
    return this.list(request);
  }

  @Post(routes.taxReturns)
  @HttpCode(200)
  @Needs(fileTaxReturns)
  async file(@Req() request: SignedInRequest, @Body() body: unknown): Promise<TaxReturns> {
    const { tenant, user } = request.session!;
    const { bookOn, ...filing } = asFiling(body);
    const late = await this.#late(request, bookOn);
    const done = await fileReturn(this.#database, this.#send, tenant, filing, { by: { user }, now: new Date() }, late);
    if ('refused' in done) throw rejected(done);
    return this.list(request);
  }

  @Get(routes.taxReturnUntaken)
  @Needs(readTaxReturns)
  async untaken(@Req() request: SignedInRequest, @Param('id') id: string): Promise<TaxReturnUntaken> {
    const done = await untakenDues(this.#database, request.session!.tenant, id);
    if (!done) throw new ApiError('not_found');
    if ('refused' in done) throw rejected(done);
    return done;
  }

  @Post(routes.taxAmendments)
  @HttpCode(200)
  @Needs(fileTaxReturns)
  async amend(@Req() request: SignedInRequest, @Param('id') id: string, @Body() body: unknown): Promise<TaxReturns> {
    const { tenant, user } = request.session!;
    const done = await requestAmendment(this.#database, tenant, id, asAmendment(body), { by: { user }, now: new Date() });
    if (!done) throw new ApiError('not_found');
    if ('refused' in done) throw rejected(done);
    return this.list(request);
  }

  @Post(routes.taxReturnOutcome)
  @HttpCode(200)
  @Needs(fileTaxReturns)
  async outcome(@Req() request: SignedInRequest, @Param('id') id: string, @Body() body: unknown): Promise<TaxReturns> {
    const { tenant, user } = request.session!;
    const recorder = { by: { user }, now: new Date() };
    const { bookOn, ...decision } = asDecision(body);
    const late = await this.#late(request, bookOn);
    const done = await decideAmendment(this.#database, this.#send, tenant, id, decision, recorder, late);
    if (!done) throw new ApiError('not_found');
    if ('refused' in done) throw rejected(done);
    return this.list(request);
  }

  @Post(routes.taxReturnWithdraw)
  @HttpCode(200)
  @Needs(fileTaxReturns)
  async withdraw(@Req() request: SignedInRequest, @Param('id') id: string, @Body() body: unknown): Promise<TaxReturns> {
    const { tenant, user } = request.session!;
    const { bookOn, ...withdrawal } = asWithdrawal(body);
    const late = await this.#late(request, bookOn);
    const code = required(body);
    if (!this.#keys) throw because('authenticator_not_set_up');
    const proven = await checkCode(this.#database, this.#keys, request.session!, { code, act: 'withdraw' }, new Date());
    if (proven !== 'accepted') throw turnedDown(proven);
    const done = await withdrawReturn(this.#database, this.#send, tenant, id, withdrawal, { user, now: new Date() }, late);
    if (!done) throw new ApiError('not_found');
    if ('refused' in done) throw rejected(done);
    return this.list(request);
  }

  @Get(routes.taxReturnOutcomePlan)
  @Needs(fileTaxReturns)
  async outcomePlan(@Req() request: SignedInRequest, @Param('id') id: string): Promise<TaxOutcomePlan> {
    const { tenant } = request.session!;
    const found = await acceptedRounding(this.#database, tenant, id);
    if (!found) throw new ApiError('not_found');
    if ('refused' in found) throw rejected(found);
    return { ...(await this.#moved(request, found.end, found.rounding)), ...(found.rounding !== 0n && { rounded: true as const }) };
  }

  @Post(routes.billSupplyInfo)
  @HttpCode(200)
  @Needs(recordSupply)
  async supplyInfo(@Req() request: SignedInRequest, @Param('id') id: string, @Body() body: unknown): Promise<SupplyInfoHeld> {
    const { tenant, user } = request.session!;
    const asked = { document: id, heldOn: asHeldOn(body), by: { user }, now: new Date() };
    const done = await recordSupplyInfo(this.#database, tenant, asked);
    if (!done) throw new ApiError('not_found');
    if ('refused' in done) throw rejected(done);
    return done;
  }

  @Post(routes.billSupplyInfoWithdraw)
  @HttpCode(200)
  @Needs(recordSupply)
  async withdrawSupply(@Req() request: SignedInRequest, @Param('id') id: string): Promise<SupplyInfoWithdrawn> {
    const { tenant, user } = request.session!;
    const done = await withdrawSupplyInfo(this.#database, tenant, { document: id, by: { user }, now: new Date() });
    if (!done) throw new ApiError('not_found');
    if ('refused' in done) throw rejected(done);
    return done;
  }

  @Post(routes.codingSupplyInfo)
  @HttpCode(200)
  @Needs(recordSupply)
  async codingSupplyInfo(@Req() request: SignedInRequest, @Param('line') line: string, @Body() body: unknown): Promise<CodingSupplyInfoHeld> {
    const { tenant, user } = request.session!;
    const asked = { line, ...asCodingSupplyInfo(body), by: { user }, now: new Date() };
    const done = await recordCodingSupplyInfo(this.#database, tenant, asked);
    if (!done) throw new ApiError('not_found');
    if ('refused' in done) throw rejected(done);
    return done;
  }

  @Post(routes.codingSupplyInfoWithdraw)
  @HttpCode(200)
  @Needs(recordSupply)
  async codingSupplyInfoWithdraw(
    @Req() request: SignedInRequest,
    @Param('line') line: string,
    @Body() body: unknown,
  ): Promise<CodingSupplyInfoWithdrawn> {
    const { tenant, user } = request.session!;
    const asked = { line, ...asCodingKey(body), by: { user }, now: new Date() };
    const done = await withdrawCodingSupplyInfo(this.#database, tenant, asked);
    if (!done) throw new ApiError('not_found');
    if ('refused' in done) throw rejected(done);
    return done;
  }

  @Post(routes.taxReturnPreview)
  @HttpCode(200)
  @Needs(readTaxReturns)
  async preview(@Req() request: SignedInRequest, @Body() body: unknown): Promise<TaxReturnPreview> {
    const done = await taxReturnPreview(this.#database, request.session!.tenant, asReturnAsked(body), new Date());
    if ('refused' in done) throw rejected(done);
    const unclaimed = allowed(request.session!.role, recordSupply) ? done.unclaimed.map(wantingSupply) : done.unclaimed;
    const { tenant } = request.session!;
    const holding = done.unsettled.count ? await this.#database.withTenant(tenant, (client) => holdingUpTo(client, tenant, done.period.end)) : [];
    return { ...done, unclaimed, holding, ...(await this.#moved(request, done.period.end, BigInt(done.rounding.amount))) };
  }
}
