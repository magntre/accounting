import { Body, Controller, Get, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { routes, type PayrollAccounts, type PayrollAccountChosen } from '../../../../libs/api/src/routes.ts';
import { Database } from '../database/database.ts';
import { payAccounts, setPayAccount } from '../pay-runs/accounts.ts';
import { rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { changePayrollAccounts, readPayrollAccounts } from './permissions.ts';
import type { SignedInRequest } from './session.controller.ts';

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

@Controller()
export class PayRunsController {
  #database: Database;

  constructor(@Inject(Database) database: Database) {
    this.#database = database;
  }

  @Get(routes.payrollAccounts)
  @Needs(readPayrollAccounts)
  async accounts(@Req() request: SignedInRequest): Promise<PayrollAccounts> {
    return { accounts: await payAccounts(this.#database, request.session!.tenant) };
  }

  @Post(routes.payrollAccounts)
  @HttpCode(200)
  @Needs(changePayrollAccounts)
  async choose(@Req() request: SignedInRequest, @Body() body: unknown): Promise<PayrollAccountChosen> {
    const { tenant, user } = request.session!;
    const { role, code } = (body ?? {}) as Record<string, unknown>;
    const chosen = { role: text(role), code: text(code) };
    const done = await setPayAccount(this.#database, tenant, chosen, { by: { user }, now: new Date() });
    if ('refused' in done) throw rejected(done);
    return done;
  }
}
