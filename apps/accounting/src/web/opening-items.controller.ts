import { Body, Controller, HttpCode, Inject, Post, Query, Req } from '@nestjs/common';
import { routes, type OpeningItems } from '../../../../libs/api/src/routes.ts';
import { Database } from '../database/database.ts';
import { addItems } from '../documents/add-items.ts';
import { file, flag } from './books.controller.ts';
import { rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { addOpeningItems } from './permissions.ts';
import type { SignedInRequest } from './session.controller.ts';

@Controller()
export class OpeningItemsController {
  #database: Database;

  constructor(@Inject(Database) database: Database) {
    this.#database = database;
  }

  @Post(routes.openingItems)
  @HttpCode(200)
  @Needs(addOpeningItems)
  async items(@Req() request: SignedInRequest, @Query() query: Record<string, unknown>, @Body() body: unknown): Promise<OpeningItems> {
    const { tenant, user } = request.session!;
    const added = await addItems(this.#database, tenant, { bytes: file(body), dryRun: flag(query.dryRun), user, now: new Date() });
    if ('refused' in added) throw rejected(added);
    return added;
  }
}
