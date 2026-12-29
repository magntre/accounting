import { Body, Controller, Get, HttpCode, Inject, Post, Query, Req } from '@nestjs/common';
import { routes, type Rates, type RatesImported } from '../../../../libs/api/src/routes.ts';
import { Database } from '../database/database.ts';
import { isDate } from '../dates.ts';
import { readRateFile } from '../fx/rate-file.ts';
import { importRates, ratePage } from '../fx/rates.ts';
import type { RateSettings } from '../fx/settings.ts';
import { foreignCurrencies } from '../money.ts';
import { file, flag } from './books.controller.ts';
import { ApiError, rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { loadRates, readRates } from './permissions.ts';
import type { SignedInRequest } from './session.controller.ts';

export const ratesConfigured = Symbol('rate settings');

@Controller()
export class RatesController {
  #database: Database;
  #settings: RateSettings;

  constructor(@Inject(Database) database: Database, @Inject(ratesConfigured) settings: RateSettings) {
    this.#database = database;
    this.#settings = settings;
  }

  @Get(routes.rates)
  @Needs(readRates)
  async rates(
    @Req() request: SignedInRequest,
    @Query('currency') currency: unknown,
    @Query('before') before: unknown,
  ): Promise<Rates> {
    if (typeof currency !== 'string' || !foreignCurrencies.includes(currency)) throw new ApiError('bad_request');
    if (before !== undefined && (typeof before !== 'string' || !isDate(before))) throw new ApiError('bad_request');
    const page = await ratePage(this.#database, request.session!.tenant, currency, before);
    return {
      rates: page.rates.map(({ currency, date, quote, quoted, source }) => {
        return { currency, date, quote, rate: quoted, source };
      }),
      next: page.next,
    };
  }

  @Post(routes.ratesImport)
  @HttpCode(200)
  @Needs(loadRates)
  async import(
    @Req() request: SignedInRequest,
    @Query('dryRun') dryRun: unknown,
    @Query('confirm') confirm: unknown,
    @Body() body: unknown,
  ): Promise<RatesImported> {
    const { tenant, user } = request.session!;
    const bytes = file(body);
    const done = await importRates(this.#database, tenant, (today) => readRateFile(bytes, today), {
      settings: this.#settings,
      by: { user },
      now: new Date(),
      confirmed: flag(confirm),
      dryRun: flag(dryRun),
    });
    if ('refused' in done) throw rejected(done);
    const replaces = done.replaces.map(({ currency, date, quote, quoted, source, was }) => {
      return { currency, date, quote, rate: quoted, source, was: { quote: was.quote, rate: was.quoted, source: was.source } };
    });
    return { added: done.added.length, corrected: done.corrected, replaces, unchanged: done.unchanged };
  }
}
