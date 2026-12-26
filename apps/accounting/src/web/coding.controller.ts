import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { routes, type CodingChoices, type CodingPlan, type CodingProposal, type CodingSaved, type CodingUndone, type LineCoding } from '../../../../libs/api/src/routes.ts';
import { prepareProposal, type Preparing } from '../assistants/proposals.ts';
import { readAnnotation, type Annotation } from '../bank/annotation.ts';
import { codingChoices } from '../bank/choices.ts';
import { mostParts, partsFrom, type Part } from '../bank/parts.ts';
import { lineCoding, shownPlan, submitCoding, submitUndo } from '../bank/submit-coding.ts';
import { Database } from '../database/database.ts';
import type { RateSettings } from '../fx/settings.ts';
import { ApiError, rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { aString, input, Offered, someTexts } from './offered.ts';
import { planCodings, prepareCodings, readCoding, saveCodings, undoCodings } from './permissions.ts';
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
  @Offered({
    tool: 'coding_choices',
    description: 'What one bank line that is still to be coded can be coded to: accounts, tax codes, open invoices or bills, and how a like line was coded before.',
    input: input({ line: aString('The id of the bank line') }, ['line']),
  })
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

  @Post(routes.codingProposal)
  @HttpCode(200)
  @Needs(prepareCodings)
  @Offered({
    tool: 'prepare_coding',
    description: 'Proposes the coding of one bank line. Nothing is booked: a person has to confirm it. A new proposal for a line replaces the one before.',
    input: input(
      {
        line: aString('The id of the bank line'),
        parts: {
          type: 'array',
          description: 'What the line is split into. The amounts add up to the amount of the line.',
          maxItems: mostParts,
          items: someTexts(
            'Either an account and an amount, or a document and an amount',
            {
              account: 'An account code',
              document: 'The id of an open invoice or bill, in place of an account',
              amount: 'A decimal amount with the sign of the line, such as -115.00',
              tax: 'A tax code',
              reason: 'The reason the tax code asks for',
              supplyInfo: 'held or not_held, where the tax code asks for it',
            },
            ['amount'],
          ),
        },
        contact: someTexts('Who the money came from or went to: a name, or the id of a contact', { id: 'The id of a contact', name: 'A name' }),
        note: aString('A note of one line'),
      },
      ['line', 'parts'],
    ),
  })
  async prepare(@Req() request: SignedInRequest & { assistant?: Preparing['assistant'] }, @Param('line') line: string, @Body() body: unknown): Promise<CodingProposal> {
    const { assistant, session } = request;
    if (!assistant) throw new ApiError('forbidden');
    const given = fields(body);
    const { tenant, user } = session!;
    const asked = { tenant, user, assistant, line, parts: partsOf(given.parts), about: annotationOf(given) };
    const prepared = await prepareProposal(this.#database, { ...asked, maxAgeDays: this.#maxAgeDays, now: new Date() });
    if ('refused' in prepared) throw rejected(prepared);
    return prepared;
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
