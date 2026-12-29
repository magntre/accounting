import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { routes, type CodingChoices, type CodingPlan, type CodingProposal, type CodingSaved, type CodingUndone, type ConversionPlan, type ConversionProposal, type ConversionSaved, type ConversionSides, type JournalUndoPlan, type LineCoding, type WaitingProposals, type WaitingTransfers } from '../../../../libs/api/src/routes.ts';
import { confirmProposal, rejectProposal } from '../assistants/deciding.ts';
import type { Assistants } from '../assistants/endpoints.ts';
import { prepareConversion, prepareProposal, type Preparing } from '../assistants/proposals.ts';
import { waitingProposals } from '../assistants/waiting.ts';
import { readAnnotation, type Annotation } from '../bank/annotation.ts';
import { codingChoices } from '../bank/choices.ts';
import { conversionSides, shownConversion, submitConversion } from '../bank/conversion-screen.ts';
import { waitingTransfers } from '../bank/transfers.ts';
import { mostParts, partsFrom, type Part } from '../bank/parts.ts';
import { lineCoding, planCodingUndo, shownPlan, submitCoding, submitUndo } from '../bank/submit-coding.ts';
import { Database } from '../database/database.ts';
import type { RateSettings } from '../fx/settings.ts';
import { allowedAssistants } from './assistants.controller.ts';
import { flag } from './books.controller.ts';
import { foreignCurrencies } from '../money.ts';
import { ApiError, rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { aString, input, Offered, someTexts } from './offered.ts';
import { allowed, planCodings, prepareCodings, readCoding, saveCodings, undoCodings } from './permissions.ts';
import { requestedLate } from './late.ts';
import { ratesConfigured } from './rates.controller.ts';
import { ledgerReads } from './reports.controller.ts';
import type { Reads } from '../reports/trial-balance.ts';
import type { SignedInRequest } from './session.controller.ts';

function fields(body: unknown): { parts?: unknown; plan?: unknown; key?: unknown; contact?: unknown; note?: unknown } {
  if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
  if (typeof body !== 'object' || body === null) throw new ApiError('bad_request');
  return body;
}

function otherOf(body: unknown): { other: string; plan: unknown } {
  const { other, plan } = fields(body) as { other?: unknown; plan?: unknown };
  if (typeof other !== 'string') throw new ApiError('bad_request');
  return { other, plan };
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

  #access: Assistants | null;

  #ledger: Reads | null;

  constructor(
    @Inject(Database) database: Database,
    @Inject(ratesConfigured) { maxAgeDays }: RateSettings,
    @Inject(allowedAssistants) access: Assistants | null,
    @Inject(ledgerReads) ledger: Reads | null,
  ) {
    this.#ledger = ledger;
    this.#database = database;
    this.#access = access;
    this.#maxAgeDays = maxAgeDays;
  }

  #late({ session }: SignedInRequest, bookOn: unknown) {
    return requestedLate(this.#database, this.#ledger, session!.tenant, bookOn);
  }

  @Get(routes.waitingTransfers)
  @Needs(readCoding)
  async transfers(@Req() request: SignedInRequest): Promise<WaitingTransfers> {
    const { tenant } = request.session!;
    return { transfers: await waitingTransfers(this.#database, tenant, new Date()) };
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

  @Get(routes.conversionSides)
  @Needs(readCoding)
  async sides(@Req() request: SignedInRequest, @Param('line') line: string, @Query() query: Record<string, unknown>): Promise<ConversionSides> {
    const { account } = query;
    if (typeof account !== 'string') throw new ApiError('bad_request');
    const asked = { tenant: request.session!.tenant, line, account, maxAgeDays: this.#maxAgeDays };
    const found = await conversionSides(this.#database, asked);
    if ('refused' in found) throw rejected(found);
    return found;
  }

  @Post(routes.conversionPlan)
  @HttpCode(200)
  @Needs(planCodings)
  async planConversion(
    @Req() request: SignedInRequest,
    @Query() query: Record<string, unknown>,
    @Param('line') line: string,
    @Body() body: unknown,
  ): Promise<ConversionPlan> {
    const { other } = otherOf(body);
    const late = await this.#late(request, query.bookOn);
    const asked = { tenant: request.session!.tenant, line, other, maxAgeDays: this.#maxAgeDays, late };
    const planned = await shownConversion(this.#database, asked);
    if ('refused' in planned) throw rejected(planned);
    return planned;
  }

  @Post(routes.conversion)
  @HttpCode(200)
  @Needs(saveCodings)
  async convert(
    @Req() request: SignedInRequest,
    @Query() query: Record<string, unknown>,
    @Param('line') line: string,
    @Body() body: unknown,
  ): Promise<ConversionSaved> {
    const { other, plan } = otherOf(body);
    if (typeof plan !== 'string') throw new ApiError('bad_request');
    const { tenant, user } = request.session!;
    const late = await this.#late(request, query.bookOn);
    const asked = { tenant, user, line, other, seen: plan, maxAgeDays: this.#maxAgeDays, late };
    const saved = await submitConversion(this.#database, asked);
    if ('refused' in saved) throw rejected(saved);
    return saved;
  }

  @Post(routes.codingPlan)
  @HttpCode(200)
  @Needs(planCodings)
  async plan(
    @Req() request: SignedInRequest,
    @Query() query: Record<string, unknown>,
    @Param('line') line: string,
    @Body() body: unknown,
  ): Promise<CodingPlan> {
    const given = fields(body);
    const { tenant } = request.session!;
    const asked = { tenant, line, parts: partsOf(given.parts), about: annotationOf(given) };
    const late = await this.#late(request, query.bookOn);
    const planned = await shownPlan(this.#database, { ...asked, maxAgeDays: this.#maxAgeDays, late });
    if ('refused' in planned) throw rejected(planned);
    return planned;
  }

  @Post(routes.codingProposal)
  @HttpCode(200)
  @Needs(prepareCodings)
  @Offered({
    tool: 'prepare_coding',
    description: 'Proposes the coding of one bank line. Nothing is booked: a person has to confirm it. A new proposal for a line replaces the one before, and a waiting conversion that holds the line.',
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
              account: 'An account code, or that of your other bank account for money moved to or from it',
              other: 'With the code of your other bank account: the id of the bank line that is the other side, not an account code. Needed when several transfers wait, or the other side is more than five days away',
              document: 'The id of an open invoice or bill, in place of an account',
              amount: 'A decimal amount with the sign of the line, such as -115.00',
              settles: 'Only for an invoice or bill in EUR or USD paid on a home currency line: what it pays of the document in its currency, with the same sign',
              tax: 'A tax code',
              reason: 'The reason the tax code asks for',
              held: 'Only on the account for money held for customers: deposit (a deposit on a sale you have agreed) or money (paid too much, by mistake, or nothing agreed yet). Ask the person which. Give the contact too. A deposit takes the tax code of the sale',
              supplyInfo: 'held or not_held, where the tax code asks for it. For money coming back on a purchase: held if you claimed its GST, not_held if you never had its tax invoice',
              currency: `Only for a payout from a payment gateway account in another currency: that currency, ${foreignCurrencies.join(' or ')}. The account is the gateway account, the amount what arrived in the bank`,
              taken: 'With currency: what was taken out of the gateway account in that currency, a decimal amount above zero without a sign, such as 120.00',
              fee: 'With currency: the fee the gateway kept out of what was taken, in that currency: a decimal amount without a sign, zero or more and less than taken. Left out, it is zero',
              feeAccount: 'With a fee above zero: the account code the fee goes to, with tax, reason and supplyInfo as that account asks',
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

  @Post(routes.conversionProposal)
  @HttpCode(200)
  @Needs(prepareCodings)
  @Offered({
    tool: 'prepare_conversion',
    description: 'Proposes one booking for money moved between two of your own bank accounts in different currencies. Give the line of each account, in either order; list_bank_lines gives their ids. Nothing is booked: a person has to confirm it. It replaces proposals waiting for either line.',
    input: input({ line: aString('The id of one bank line'), other: aString('The id of the line on the other account') }, ['line', 'other']),
  })
  async proposeConversion(@Req() request: SignedInRequest & { assistant?: Preparing['assistant'] }, @Param('line') line: string, @Body() body: unknown): Promise<ConversionProposal> {
    const { assistant, session } = request;
    if (!assistant) throw new ApiError('forbidden');
    const { tenant, user } = session!;
    const asked = { tenant, user, assistant, line, other: otherOf(body).other, maxAgeDays: this.#maxAgeDays, now: new Date() };
    const prepared = await prepareConversion(this.#database, asked);
    if ('refused' in prepared) throw rejected(prepared);
    return prepared;
  }

  readonly #permits = (assistant: string): boolean => this.#access?.permits(assistant) ?? false;

  @Get(routes.proposals)
  @Needs(saveCodings)
  async proposals(@Req() request: SignedInRequest): Promise<WaitingProposals> {
    const { tenant, user } = request.session!;
    const late = await this.#late(request, undefined);
    const asked = { tenant, user, permits: this.#permits, maxAgeDays: this.#maxAgeDays, now: new Date(), late };
    return { proposals: await waitingProposals(this.#database, asked) };
  }

  @Post(routes.proposalConfirm)
  @HttpCode(200)
  @Needs(saveCodings)
  async confirm(
    @Req() request: SignedInRequest,
    @Query() query: Record<string, unknown>,
    @Param('proposal') proposal: string,
    @Body() body: unknown,
  ): Promise<CodingSaved> {
    const { tenant, user } = request.session!;
    const { plan } = fields(body);
    if (typeof plan !== 'string') throw new ApiError('bad_request');
    const asked = { tenant, user, proposal, seen: plan, permits: this.#permits, maxAgeDays: this.#maxAgeDays, now: new Date() };
    const late = await this.#late(request, query.bookOn);
    const saved = await confirmProposal(this.#database, { ...asked, late });
    if ('refused' in saved) throw rejected(saved);
    return saved;
  }

  @Post(routes.proposalReject)
  @HttpCode(204)
  @Needs(saveCodings)
  async reject(@Req() request: SignedInRequest, @Param('proposal') proposal: string): Promise<void> {
    const { tenant, user } = request.session!;
    const stopped = await rejectProposal(this.#database, { tenant, user, proposal, now: new Date() });
    if (stopped) throw rejected(stopped);
  }

  @Post(routes.coding)
  @HttpCode(200)
  @Needs(saveCodings)
  async save(
    @Req() request: SignedInRequest,
    @Query() query: Record<string, unknown>,
    @Param('line') line: string,
    @Body() body: unknown,
  ): Promise<CodingSaved> {
    const { tenant, user } = request.session!;
    const given = fields(body);
    const { parts, plan } = given;
    if (typeof plan !== 'string') throw new ApiError('bad_request');
    const asked = { tenant, user, line, parts: partsOf(parts), seen: plan, about: annotationOf(given) };
    const late = await this.#late(request, query.bookOn);
    const saved = await submitCoding(this.#database, { ...asked, maxAgeDays: this.#maxAgeDays, late });
    if ('refused' in saved) throw rejected(saved);
    return saved;
  }

  @Post(routes.codingUndo)
  @HttpCode(200)
  @Needs(undoCodings)
  async undo(
    @Req() request: SignedInRequest,
    @Query() query: Record<string, unknown>,
    @Param('line') line: string,
    @Body() body: unknown,
  ): Promise<CodingUndone | JournalUndoPlan> {
    const { tenant, user } = request.session!;
    const { key } = fields(body);
    if (typeof key !== 'string') throw new ApiError('bad_request');
    const asked = { tenant, user, line, key, late: await this.#late(request, query.bookOn) };
    const undone = flag(query.dryRun) ? await planCodingUndo(this.#database, asked) : await submitUndo(this.#database, asked);
    if (!undone) throw new ApiError('not_found');
    if ('refused' in undone) throw rejected(undone);
    return undone;
  }

  @Get(routes.coding)
  @Needs(readCoding)
  async coding(@Req() request: SignedInRequest, @Param('line') line: string): Promise<LineCoding> {
    const { tenant, role } = request.session!;
    const found = await lineCoding(this.#database, tenant, line, (permission) => allowed(role, permission));
    if (!found) throw new ApiError('not_found');
    return found;
  }
}
