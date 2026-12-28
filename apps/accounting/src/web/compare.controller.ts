import { Body, Controller, Get, HttpCode, Inject, Post, Query, Req, Res } from '@nestjs/common';
import { routes, type CompareEntries, type CompareMatching, type CompareSetup, type Comparison, type GstComparison, type GstPeriods } from '../../../../libs/api/src/routes.ts';
import { causeLinks, comparisonAnswer, gstComparisonAnswer } from '../compare/answer.ts';
import { compareGstReturn } from '../compare/gst-return.ts';
import { judgeCompareMapping } from '../compare/mapping.ts';
import { savedMatching, saveMatching } from '../compare/matching.ts';
import { compareEntries } from '../compare/month.ts';
import { compareTrialBalance } from '../compare/trial-balance.ts';
import { Database } from '../database/database.ts';
import { today } from '../dates.ts';
import type { RateSettings } from '../fx/settings.ts';
import { refused } from '../refusal.ts';
import { books } from '../reports/reports.ts';
import type { PlacedAccount } from '../reports/profit-and-loss.ts';
import { periodsNotRecorded } from '../tax/returns.ts';
import type { Reads } from '../reports/trial-balance.ts';
import { file } from './books.controller.ts';
import { ApiError, rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { readComparison, readTaxReturns, runComparison, saveCompareMatching } from './permissions.ts';
import { ratesConfigured } from './rates.controller.ts';
import { ledgerReads } from './reports.controller.ts';
import { asDate, ledgerFailure } from './report-queries.ts';
import type { Response } from './response.ts';
import type { SignedInRequest } from './session.controller.ts';
import { leavePlace, TakesEntries } from './uploads.ts';

@Controller()
export class CompareController {
  #database: Database;
  #ledger: Reads | null;
  #rates: RateSettings;

  constructor(
    @Inject(Database) database: Database,
    @Inject(ledgerReads) ledger: Reads | null,
    @Inject(ratesConfigured) rates: RateSettings,
  ) {
    this.#database = database;
    this.#ledger = ledger;
    this.#rates = rates;
  }

  @Get(routes.compare)
  @Needs(readComparison)
  async setup(@Req() request: SignedInRequest): Promise<CompareSetup> {
    const { tenant } = request.session!;
    const found = await books<PlacedAccount>(this.#database, tenant, today('UTC', new Date()));
    if ('refused' in found) throw rejected(found);
    const accounts = found.chart.map(({ code, name }) => ({ code, name }));
    const gst = found.chart.flatMap(({ code, role }) => (role === 'tax' || role === 'tax_pending' ? [code] : []));
    return { matching: await savedMatching(this.#database, tenant), accounts, gst };
  }

  @Post(routes.compareMatching)
  @HttpCode(200)
  @Needs(saveCompareMatching)
  async save(@Req() request: SignedInRequest, @Body() body: unknown): Promise<CompareMatching> {
    if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
    const { tenant, user } = request.session!;
    const saved = await saveMatching(this.#database, tenant, user, body, today('UTC', new Date()));
    if ('refused' in saved) throw rejected(saved);
    return saved;
  }

  @Get(routes.compareGstReturn)
  @Needs(readTaxReturns)
  async gstPeriods(@Req() request: SignedInRequest): Promise<GstPeriods> {
    return { periods: await periodsNotRecorded(this.#database, request.session!.tenant, new Date()) };
  }

  @Post(routes.compareGstReturn)
  @HttpCode(200)
  @Needs(readTaxReturns)
  async gstReturn(@Req() request: SignedInRequest, @Body() body: unknown): Promise<GstComparison> {
    if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
    const { periodEnd, boxes } = (body ?? {}) as { periodEnd?: unknown; boxes?: unknown };
    const typed = typeof boxes === 'string' ? boxes : '';
    const compared = await compareGstReturn(this.#database, request.session!.tenant, asDate(periodEnd), typed, new Date());
    if ('refused' in compared) throw rejected(compared);
    return gstComparisonAnswer(compared);
  }

  @Post(routes.compare)
  @HttpCode(200)
  @Needs(runComparison)
  async run(@Req() request: SignedInRequest, @Query('date') date: unknown, @Body() body: unknown): Promise<Comparison> {
    if (!this.#ledger) throw new ApiError('reports_not_set_up');
    const { tenant } = request.session!;
    const day = asDate(date);
    const bytes = file(body);
    const mapping = await this.#mapping(tenant);
    try {
      const asked = { date: day, mapping, maxAgeDays: this.#rates.maxAgeDays };
      const compared = await compareTrialBalance(this.#database, this.#ledger, tenant, bytes, asked);
      if ('refused' in compared) throw rejected(compared);
      const links = await this.#database.withTenant(tenant, (client) => causeLinks(client, tenant, compared.causes));
      return comparisonAnswer(compared, links);
    } catch (error) {
      throw error instanceof ApiError ? error : ledgerFailure(error);
    }
  }

  @Post(routes.compareEntries)
  @HttpCode(200)
  @Needs(runComparison)
  @TakesEntries()
  async entries(
    @Req() request: SignedInRequest,
    @Res({ passthrough: true }) response: Response,
    @Query('date') date: unknown,
    @Query('codes') codes: unknown,
    @Body() body: unknown,
  ): Promise<CompareEntries> {
    try {
      if (!this.#ledger) throw new ApiError('reports_not_set_up');
      const { tenant } = request.session!;
      const day = asDate(date);
      const bytes = file(body);
      const asked = { date: day, codes: typeof codes === 'string' && codes ? codes.split(',') : [], mapping: await this.#mapping(tenant), abandoned: () => response.destroyed };
      const compared = await compareEntries(this.#database, this.#ledger, tenant, bytes, asked);
      if ('refused' in compared) throw rejected(compared);
      return compared;
    } catch (error) {
      if (response.destroyed) throw new ApiError('bad_request', { details: [{ code: 'abandoned' }] });
      throw error instanceof ApiError ? error : ledgerFailure(error);
    } finally {
      leavePlace(request);
    }
  }

  async #mapping(tenant: string) {
    const matching = await savedMatching(this.#database, tenant);
    if (!matching) throw rejected(refused({ code: 'no_matching', message: 'name the columns of the file first' }));
    const mapping = judgeCompareMapping(JSON.stringify(matching));
    if ('refused' in mapping) throw rejected(mapping);
    return mapping;
  }
}
