import { Body, Controller, Get, HttpCode, Inject, Post, Query, Req } from '@nestjs/common';
import { routes, type FixedAsset, type FixedAssets, type FixedAssetsImported, type NewFixedAsset } from '../../../../libs/api/src/routes.ts';
import { asAssetUse, asNewAsset } from '../assets/asked.ts';
import { importAssets } from '../assets/import.ts';
import { addAsset, fixedAssets, removeAsset, setBusinessUse } from '../assets/register.ts';
import { Database } from '../database/database.ts';
import type { Refused } from '../refusal.ts';
import { file, flag } from './books.controller.ts';
import { rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { changeAssets, readAssets } from './permissions.ts';
import { text, type Params } from './report-queries.ts';
import type { SignedInRequest } from './session.controller.ts';

function answered<Result extends object>(done: Result | Refused): Result {
  if ('refused' in done) throw rejected(done);
  return done;
}

@Controller()
export class AssetsController {
  #database: Database;

  constructor(@Inject(Database) database: Database) {
    this.#database = database;
  }

  @Get(routes.assets)
  @Needs(readAssets)
  async list(@Req() request: SignedInRequest): Promise<FixedAssets> {
    return fixedAssets(this.#database, request.session!.tenant);
  }

  @Post(routes.assets)
  @HttpCode(200)
  @Needs(changeAssets)
  async add(@Req() request: SignedInRequest, @Body() body: unknown): Promise<FixedAsset> {
    const { tenant, user } = request.session!;
    return answered(await addAsset(this.#database, tenant, asNewAsset(body), { by: { user }, now: new Date() }));
  }

  @Post(routes.assetsImport)
  @HttpCode(200)
  @Needs(changeAssets)
  async import(@Req() request: SignedInRequest, @Query('dryRun') dryRun: unknown, @Body() body: unknown): Promise<FixedAssetsImported> {
    const { tenant, user } = request.session!;
    return answered(await importAssets(this.#database, tenant, file(body), { by: { user }, now: new Date(), dryRun: flag(dryRun) }));
  }

  @Post(routes.assetRemovals)
  @HttpCode(200)
  @Needs(changeAssets)
  async remove(@Req() request: SignedInRequest, @Body() body: unknown): Promise<{ changed: boolean }> {
    const { tenant, user } = request.session!;
    const { id } = (body ?? {}) as Params;
    return answered(await removeAsset(this.#database, tenant, text(id), { by: { user }, now: new Date() }));
  }

  @Post(routes.assetUses)
  @HttpCode(200)
  @Needs(changeAssets)
  async use(@Req() request: SignedInRequest, @Body() body: unknown): Promise<FixedAsset> {
    const { tenant, user } = request.session!;
    return answered(await setBusinessUse(this.#database, tenant, asAssetUse(body), { by: { user }, now: new Date() }));
  }
}
