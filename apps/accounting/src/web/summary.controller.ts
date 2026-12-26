import { Body, Controller, Get, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { routes, type SummaryLayout } from '../../../../libs/api/src/routes.ts';
import { Database } from '../database/database.ts';
import { readWidgets, savedLayout, saveLayout } from '../summary/layout.ts';
import { ApiError } from './errors.ts';
import { Needs } from './needs.ts';
import { readSummaryLayout, writeSummaryLayout } from './permissions.ts';
import type { SignedInRequest } from './session.controller.ts';

@Controller()
export class SummaryController {
  #database: Database;

  constructor(@Inject(Database) database: Database) {
    this.#database = database;
  }

  @Get(routes.summaryLayout)
  @Needs(readSummaryLayout)
  layout(@Req() request: SignedInRequest): Promise<SummaryLayout> {
    const { tenant, user } = request.session!;
    return savedLayout(this.#database, tenant, user);
  }

  @Post(routes.summaryLayout)
  @HttpCode(200)
  @Needs(writeSummaryLayout)
  arrange(@Req() request: SignedInRequest, @Body() body: unknown): Promise<SummaryLayout> {
    if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
    const widgets = readWidgets(body);
    if (!widgets) throw new ApiError('bad_request');
    const { tenant, user } = request.session!;
    return saveLayout(this.#database, tenant, user, widgets);
  }
}
