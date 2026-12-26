import { Controller, Get, Inject, Req } from '@nestjs/common';
import { routes, type MenuFigures, type RefusedBookings } from '../../../../libs/api/src/routes.ts';
import { Database } from '../database/database.ts';
import { menuFigures } from '../menu/figures.ts';
import { listRefused } from '../menu/refused.ts';
import { Needs } from './needs.ts';
import { allowed, readMenu, readPostings } from './permissions.ts';
import type { SignedInRequest } from './session.controller.ts';

@Controller()
export class MenuController {
  #database: Database;

  constructor(@Inject(Database) database: Database) {
    this.#database = database;
  }

  @Get(routes.menuFigures)
  @Needs(readMenu)
  figures(@Req() request: SignedInRequest): Promise<MenuFigures> {
    const { tenant, role } = request.session!;
    return menuFigures(this.#database, tenant, (permission) => allowed(role, permission), new Date());
  }

  @Get(routes.refusedPostings)
  @Needs(readPostings)
  async refused(@Req() request: SignedInRequest): Promise<RefusedBookings> {
    const { tenant } = request.session!;
    return this.#database.withTenant(tenant, (client) => listRefused(client, tenant));
  }
}
