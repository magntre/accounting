import { Body, Controller, Get, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { routes, type GatewayChosen, type Gateways } from '../../../../libs/api/src/routes.ts';
import { Database } from '../database/database.ts';
import { chooseGateway, gatewayOverview } from '../invoices/gateways.ts';
import { ApiError, rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { changeGateways, readGateways } from './permissions.ts';
import type { SignedInRequest } from './session.controller.ts';

@Controller()
export class GatewaysController {
  readonly #database: Database;

  constructor(@Inject(Database) database: Database) {
    this.#database = database;
  }

  @Get(routes.gateways)
  @Needs(readGateways)
  async overview(@Req() request: SignedInRequest): Promise<Gateways> {
    return gatewayOverview(this.#database, request.session!.tenant);
  }

  @Post(routes.gateways)
  @HttpCode(200)
  @Needs(changeGateways)
  async choose(@Req() request: SignedInRequest, @Body() body: unknown): Promise<GatewayChosen> {
    const { tenant, user } = request.session!;
    const { gateway, currency, code } = (body ?? {}) as Record<string, unknown>;
    if (typeof gateway !== 'string' || typeof currency !== 'string' || typeof code !== 'string') throw new ApiError('bad_request');
    const done = await chooseGateway(this.#database, tenant, { gateway, currency, code }, { by: { user }, now: new Date() });
    if (typeof done !== 'boolean') throw rejected(done);
    return { changed: done };
  }
}
