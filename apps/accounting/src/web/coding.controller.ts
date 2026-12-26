import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { routes, type CodingChoices, type CodingPlan, type CodingSaved, type CodingUndone, type LineCoding } from '../../../../libs/api/src/routes.ts';
import { readAnnotation, type Annotation } from '../bank/annotation.ts';
import { codingChoices } from '../bank/choices.ts';
import { partsFrom, type Part } from '../bank/parts.ts';
import { lineCoding, shownPlan, submitCoding, submitUndo } from '../bank/submit-coding.ts';
import { Database } from '../database/database.ts';
import type { RateSettings } from '../fx/settings.ts';
import { ApiError, rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { planCodings, readCoding, saveCodings, undoCodings } from './permissions.ts';
import { ratesConfigured } from './rates.controller.ts';
import type { SignedInRequest } from './session.controller.ts';

function fields(body: unknown): { parts?: unknown; plan?: unknown; key?: unknown; contact?: unknown; note?: unknown } {
  if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
  if (typeof body !== 'object' || body === null) throw new ApiError('bad_request');
  return body;
}

function partsOf(given: unknown): Part[] {
  const parts = partsFrom(given);
  if ('refused' in parts) throw rejected(parts);
  return parts;
}

function annotationOf(given: { contact?: unknown; note?: unknown }): Annotation {
  const read = readAnnotation(given);
  if ('refused' in read) throw rejected(read);
  return read;
}

@Controller()
export class CodingController {
  #database: Database;

  #maxAgeDays: number;

  constructor(@Inject(Database) database: Database, @Inject(ratesConfigured) { maxAgeDays }: RateSettings) {
    this.#database = database;
    this.#maxAgeDays = maxAgeDays;
  }

  @Get(routes.codingChoices)
  @Needs(readCoding)
  async choices(@Req() request: SignedInRequest, @Param('line') line: string): Promise<CodingChoices> {
    const found = await codingChoices(this.#database, request.session!.tenant, line);
    if (!found) throw new ApiError('not_found');
    if ('refused' in found) throw rejected(found);
    return found;
  }

  @Post(routes.codingPlan)
  @HttpCode(200)
  @Needs(planCodings)
  async plan(@Req() request: SignedInRequest, @Param('line') line: string, @Body() body: unknown): Promise<CodingPlan> {
    const given = fields(body);
    const { tenant } = request.session!;
    const asked = { tenant, line, parts: partsOf(given.parts), about: annotationOf(given) };
    const planned = await shownPlan(this.#database, { ...asked, maxAgeDays: this.#maxAgeDays });
    if ('refused' in planned) throw rejected(planned);
    return planned;
  }

  @Post(routes.coding)
  @HttpCode(200)
  @Needs(saveCodings)
  async save(@Req() request: SignedInRequest, @Param('line') line: string, @Body() body: unknown): Promise<CodingSaved> {
    const { tenant, user } = request.session!;
    const given = fields(body);
    const { parts, plan } = given;
    if (typeof plan !== 'string') throw new ApiError('bad_request');
    const asked = { tenant, user, line, parts: partsOf(parts), seen: plan, about: annotationOf(given) };
    const saved = await submitCoding(this.#database, { ...asked, maxAgeDays: this.#maxAgeDays });
    if ('refused' in saved) throw rejected(saved);
    return saved;
  }

  @Post(routes.codingUndo)
  @HttpCode(200)
  @Needs(undoCodings)
  async undo(@Req() request: SignedInRequest, @Param('line') line: string, @Body() body: unknown): Promise<CodingUndone> {
    const { tenant, user } = request.session!;
    const { key } = fields(body);
    if (typeof key !== 'string') throw new ApiError('bad_request');
    const undone = await submitUndo(this.#database, { tenant, user, line, key });
    if (!undone) throw new ApiError('not_found');
    if ('refused' in undone) throw rejected(undone);
    return undone;
  }

  @Get(routes.coding)
  @Needs(readCoding)
  async coding(@Req() request: SignedInRequest, @Param('line') line: string): Promise<LineCoding> {
    const found = await lineCoding(this.#database, request.session!.tenant, line);
    if (!found) throw new ApiError('not_found');
    return found;
  }
}
