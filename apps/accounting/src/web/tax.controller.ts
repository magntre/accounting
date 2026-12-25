import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import { routes, type SupplyInfoHeld, type TaxReturn, type TaxReturnPreview, type TaxReturns, type TaxReturnUntaken } from '../../../../libs/api/src/routes.ts';
import { Database } from '../database/database.ts';
import type { Send } from '../books/submit-opening.ts';
import { recordSupplyInfo } from '../documents/supply-info.ts';
import { decideAmendment, requestAmendment, untakenDues } from '../tax/amendments.ts';
import { fileReturn, taxReturns } from '../tax/filing.ts';
import { taxReturnCsv } from '../tax/record-csv.ts';
import { taxReturn } from '../tax/record.ts';
import { taxReturnPreview } from '../tax/returns.ts';
import { sendPending } from './books.controller.ts';
import { ApiError, rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { exportTaxReturns, fileTaxReturns, readTaxReturns, recordSupply } from './permissions.ts';
import { asFiling, asHeldOn, asReturnAsked, asReturnId, asAmendment, asDecision } from './report-queries.ts';
import { download, type Response } from './response.ts';
import type { SignedInRequest } from './session.controller.ts';

@Controller()
export class TaxController {
  #database: Database;

  #send: Send | null;

  constructor(@Inject(Database) database: Database, @Inject(sendPending) send: Send | null) {
    this.#database = database;
    this.#send = send;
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

  @Post(routes.taxReturns)
  @HttpCode(200)
  @Needs(fileTaxReturns)
  async file(@Req() request: SignedInRequest, @Body() body: unknown): Promise<TaxReturns> {
    const { tenant, user } = request.session!;
    const done = await fileReturn(this.#database, this.#send, tenant, asFiling(body), { by: { user }, now: new Date() });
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
    const done = await decideAmendment(this.#database, this.#send, tenant, id, asDecision(body), recorder);
    if (!done) throw new ApiError('not_found');
    if ('refused' in done) throw rejected(done);
    return this.list(request);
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

  @Post(routes.taxReturnPreview)
  @HttpCode(200)
  @Needs(readTaxReturns)
  async preview(@Req() request: SignedInRequest, @Body() body: unknown): Promise<TaxReturnPreview> {
    const done = await taxReturnPreview(this.#database, request.session!.tenant, asReturnAsked(body), new Date());
    if ('refused' in done) throw rejected(done);
    return done;
  }
}
