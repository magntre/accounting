import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { routes, type SupplyInfoHeld, type TaxReturnPreview, type TaxReturns } from '../../../../libs/api/src/routes.ts';
import { Database } from '../database/database.ts';
import { recordSupplyInfo } from '../documents/supply-info.ts';
import { taxReturns } from '../tax/filing.ts';
import { taxReturnPreview } from '../tax/returns.ts';
import { ApiError, rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { readTaxReturns, recordSupply } from './permissions.ts';
import { asHeldOn, asReturnAsked } from './report-queries.ts';
import type { SignedInRequest } from './session.controller.ts';

@Controller()
export class TaxController {
  #database: Database;

  constructor(@Inject(Database) database: Database) {
    this.#database = database;
  }

  @Get(routes.taxReturns)
  @Needs(readTaxReturns)
  async list(@Req() request: SignedInRequest): Promise<TaxReturns> {
    const done = await taxReturns(this.#database, request.session!.tenant);
    if ('refused' in done) throw rejected(done);
    return done;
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
