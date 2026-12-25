import { Controller, Get, Inject, Param, Query, Req } from '@nestjs/common';
import { routes, type BankAccounts, type BankLines } from '../../../../libs/api/src/routes.ts';
import { bankAccounts } from '../bank/accounts.ts';
import { placeOf } from '../bank/pages.ts';
import { linePage } from '../bank/views.ts';
import { Database } from '../database/database.ts';
import { decimalsOf } from '../money.ts';
import { flag } from './books.controller.ts';
import { ApiError } from './errors.ts';
import { Needs } from './needs.ts';
import { readBank } from './permissions.ts';
import type { SignedInRequest } from './session.controller.ts';

@Controller()
export class BankController {
  #database: Database;

  constructor(@Inject(Database) database: Database) {
    this.#database = database;
  }

  @Get(routes.bankAccounts)
  @Needs(readBank)
  async accounts(@Req() request: SignedInRequest): Promise<BankAccounts> {
    const accounts = await bankAccounts(this.#database, request.session!.tenant);
    return {
      accounts: accounts.map(({ id, code, label, currency, firstDate, kind }) => {
        return { id, code, label, currency, decimals: decimalsOf(currency), firstDate, kind };
      }),
    };
  }

  @Get(routes.bankLines)
  @Needs(readBank)
  async lines(
    @Req() request: SignedInRequest,
    @Param('id') account: string,
    @Query('before') before: unknown,
    @Query('open') open: unknown,
  ): Promise<BankLines> {
    const place = typeof before === 'string' ? placeOf(before) : undefined;
    if (before !== undefined && !place) throw new ApiError('bad_request');
    const page = await linePage(this.#database, request.session!.tenant, account, place, flag(open));
    if (!page) throw new ApiError('not_found');
    return {
      lines: page.lines.map(({ id, date, amount, currency, description, excluded, held, coding }) => {
        const state = coding && { state: coding };
        return { id, date, amount: { amount, currency }, description, excluded, held, coding: state };
      }),
      next: page.next,
      open: page.open,
    };
  }
}
