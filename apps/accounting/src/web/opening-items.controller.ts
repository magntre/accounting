import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { routes, type OpeningItemList, type OpeningItemRemoved, type OpeningItems } from '../../../../libs/api/src/routes.ts';
import { Database } from '../database/database.ts';
import { addItems, itemList } from '../documents/add-items.ts';
import { file, flag } from './books.controller.ts';
import { removeItem } from '../documents/open-items.ts';
import { rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { addOpeningItems, readOpeningItems, removeOpeningItems } from './permissions.ts';
import type { SignedInRequest } from './session.controller.ts';

@Controller()
export class OpeningItemsController {
  #database: Database;

  constructor(@Inject(Database) database: Database) {
    this.#database = database;
  }

  @Get(routes.openingItems)
  @Needs(readOpeningItems)
  async list(@Req() request: SignedInRequest): Promise<OpeningItemList> {
    const list = await itemList(this.#database, request.session!.tenant);
    if ('refused' in list) throw rejected(list);
    return list;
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

  @Delete(routes.openingItem)
  @Needs(removeOpeningItems)
  async remove(@Param('id') id: string, @Req() request: SignedInRequest): Promise<OpeningItemRemoved> {
    const { tenant, user } = request.session!;
    const removed = await removeItem(this.#database, tenant, id, { by: { user }, now: new Date() });
    if ('refused' in removed) throw rejected(removed);
    return removed;
  }
}
