import { Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { routes, type PayrollAccounts, type PayrollAccountChosen, type PayRunDetail, type PayRunList, type UnbookedRuns } from '../../../../libs/api/src/routes.ts';
import { Database } from '../database/database.ts';
import { payAccounts, payCandidates, setPayAccount, typesOf } from '../pay-runs/accounts.ts';
import { payRunDetail, payRunList } from '../pay-runs/read.ts';
import { unbookedRuns } from '../pay-runs/take.ts';
import { rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { changePayrollAccounts, readPayrollAccounts, readPayrollRuns } from './permissions.ts';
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
    const { tenant } = request.session!;
    const accounts = await payAccounts(this.#database, tenant);
    return {
      accounts: accounts.map((each) => ({ ...each, types: typesOf(each.role) })),
      candidates: await payCandidates(this.#database, tenant),
    };
  }

  @Get(routes.payrollUnbooked)
  @Needs(readPayrollRuns)
  async unbooked(@Req() request: SignedInRequest): Promise<UnbookedRuns> {
    const runs = await unbookedRuns(this.#database, request.session!.tenant);
    return { runs: runs.map(({ reason, ...run }) => ({ ...run, reason: reason || null })), waiting: runs.length };
  }

  @Get(routes.payrollRuns)
  @Needs(readPayrollRuns)
  list(@Req() request: SignedInRequest): Promise<PayRunList> {
    return payRunList(this.#database, request.session!.tenant);
  }

  @Get(routes.payrollRun)
  @Needs(readPayrollRuns)
  async one(@Req() request: SignedInRequest, @Param('id') id: string): Promise<PayRunDetail> {
    const run = await payRunDetail(this.#database, request.session!.tenant, id);
    if (!run) throw new NotFoundException();
    return run;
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
