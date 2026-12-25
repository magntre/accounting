import { Controller, Get, Inject, Query, Req, Res } from '@nestjs/common';
import { routes, type AccountLinesPage, type TrialBalance } from '../../../../libs/api/src/routes.ts';
import { Database } from '../database/database.ts';
import type { Refused } from '../refusal.ts';
import { accountLinesCsv, trialBalanceCsv } from '../reports/export.ts';
import { accountLines, trialBalance, type LinesAsked } from '../reports/reports.ts';
import type { Reads } from '../reports/trial-balance.ts';
import { ApiError, rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { exportAccountLines, exportTrialBalance, readAccountLines, readTrialBalance } from './permissions.ts';
import { asDate, asRange, everyPage, ledgerFailure, text, type Params } from './report-queries.ts';
import type { Response } from './response.ts';
import type { SignedInRequest } from './session.controller.ts';

export const ledgerReads = Symbol('ledger reads');

const exportPageLines = 1000;

function download(response: Response, filename: string, body: string): string {
  response.setHeader('Content-Type', 'text/csv; charset=utf-8');
  response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return body;
}

function answered<Result extends object>(done: Result | Refused): Result {
  if ('refused' in done) throw rejected(done);
  return done;
}

@Controller()
export class ReportsController {
  #database: Database;
  #ledger: Reads | null;

  constructor(@Inject(Database) database: Database, @Inject(ledgerReads) ledger: Reads | null) {
    this.#database = database;
    this.#ledger = ledger;
  }

  async #read<Result extends object>(work: (ledger: Reads) => Promise<Result | Refused>): Promise<Result> {
    if (!this.#ledger) throw new ApiError('unavailable');
    try {
      return answered(await work(this.#ledger));
    } catch (error) {
      throw ledgerFailure(error);
    }
  }

  @Get(routes.trialBalance)
  @Needs(readTrialBalance)
  trialBalance(@Req() request: SignedInRequest, @Query() query: Params): Promise<TrialBalance> {
    const date = asDate(query.date);
    return this.#read((ledger) => trialBalance(this.#database, ledger, request.session!.tenant, date));
  }

  @Get(routes.trialBalanceExport)
  @Needs(exportTrialBalance)
  async trialBalanceExport(
    @Req() request: SignedInRequest,
    @Query() query: Params,
    @Res({ passthrough: true }) response: Response,
  ): Promise<string> {
    const date = asDate(query.date);
    const found = await this.#read((ledger) => trialBalance(this.#database, ledger, request.session!.tenant, date));
    return download(response, 'trial-balance.csv', trialBalanceCsv(found));
  }

  @Get(routes.accountLines)
  @Needs(readAccountLines)
  accountLines(@Req() request: SignedInRequest, @Query() query: Params): Promise<AccountLinesPage> {
    const asked: LinesAsked = { code: text(query.code), ...asRange(query), page: text(query.page, true) || undefined };
    return this.#read((ledger) => accountLines(this.#database, ledger, request.session!.tenant, asked));
  }

  @Get(routes.accountLinesExport)
  @Needs(exportAccountLines)
  async accountLinesExport(
    @Req() request: SignedInRequest,
    @Query() query: Params,
    @Res({ passthrough: true }) response: Response,
  ): Promise<string> {
    const asked: LinesAsked = { code: text(query.code), ...asRange(query), size: exportPageLines };
    const pages = await everyPage((page) =>
      this.#read<AccountLinesPage>((ledger) => accountLines(this.#database, ledger, request.session!.tenant, { ...asked, page })),
    );
    return download(response, 'account-lines.csv', accountLinesCsv(pages));
  }
}
