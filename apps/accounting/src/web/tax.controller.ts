import { Body, Controller, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { routes, type TaxReturnPreview } from '../../../../libs/api/src/routes.ts';
import { Database } from '../database/database.ts';
import { taxReturnPreview } from '../tax/returns.ts';
import { rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { readTaxReturns } from './permissions.ts';
import { asReturnAsked } from './report-queries.ts';
import type { SignedInRequest } from './session.controller.ts';

@Controller()
export class TaxController {
  #database: Database;

  constructor(@Inject(Database) database: Database) {
    this.#database = database;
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
