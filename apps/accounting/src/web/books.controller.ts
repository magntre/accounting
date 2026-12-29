import { Body, Controller, Get, HttpCode, Inject, Post, Query, Req } from '@nestjs/common';
import { accountRoles, isAccountRole } from '../../../../libs/api/src/account-roles.ts';
import { isGstSource, routes, type AccountAdded, type AccountChanged, type AccountOffer, type AccountRoleChosen, type AccountRoles, type Accounts, type AccountUsed, type BusinessName, type BalanceDateChoice, type BalanceDatePlan, type Imported, type Opening, type OpeningPlan, type StarterAdded, type WaitingPostings } from '../../../../libs/api/src/routes.ts';
import { approveBalanceDate, balanceDateChoice, chooseBalanceDate, planBalanceDate, takeBackBalanceDate } from '../books/balance-date-choice.ts';
import { importAccounts } from '../books/import-accounts.ts';
import { addStarterChart, isStarterKind } from '../books/starter-chart.ts';
import { setBooksName } from '../books/name.ts';
import { delivered, submitOpening, type Send } from '../books/submit-opening.ts';
import { corrections } from '../books/opening-correction.ts';
import { setInUse } from '../books/account-use.ts';
import { addAccount, changeAccount, offerAccount } from '../books/own-account.ts';
import { listAccounts, openingEntry } from '../books/views.ts';
import { openingGstMoved, takeBackOpeningGst } from '../documents/opening-gst-back.ts';
import { openingGstView, saveOpeningGst } from '../documents/opening-gst.ts';
import type { Reads } from '../reports/trial-balance.ts';
import { Database } from '../database/database.ts';
import { isDate } from '../dates.ts';
import { refused } from '../refusal.ts';
import { chosenRoles, setRole, usedCodes } from '../tax/roles.ts';
import { overdueMinutes, overduePostings } from '../outbox/store.ts';
import { ApiError, rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { ledgerReads, requestedLate } from './late.ts';
import { input, Offered } from './offered.ts';
import { allowed, bookOpening, changeAccountRoles, importChart, readAccounts, readOpening, readPostings, recordTaxRegistration, renameBooks, changeBalanceDate } from './permissions.ts';
import type { SignedInRequest } from './session.controller.ts';

export const sendPending = Symbol('send pending postings');
export const servedTenant = Symbol('the business whose bookings are delivered');

type Params = Record<string, unknown>;

export function flag(value: unknown = 'false'): boolean {
  if (value !== 'true' && value !== 'false') throw new ApiError('bad_request');
  return value === 'true';
}

export function file(body: unknown): Buffer {
  if (!Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
  return body;
}

function askedGst(gst: unknown): { filingMonths: number; confirmed: boolean } | undefined {
  if (gst === undefined) return undefined;
  const { filingMonths, confirmed = false } = (gst ?? {}) as Record<string, unknown>;
  if (typeof filingMonths !== 'number' || typeof confirmed !== 'boolean') throw new ApiError('bad_request');
  return { filingMonths, confirmed };
}

export function askedBalanceDate(body: unknown): { month: number; lastEnd: string | undefined; approved: boolean; gst?: ReturnType<typeof askedGst> } {
  const { month, lastEnd, approved = false, gst } = (body ?? {}) as Record<string, unknown>;
  if (typeof month !== 'number' || typeof approved !== 'boolean' || (lastEnd !== undefined && (typeof lastEnd !== 'string' || !isDate(lastEnd)))) {
    throw new ApiError('bad_request');
  }
  const tax = askedGst(gst);
  return { month, lastEnd, approved, ...(tax && { gst: tax }) };
}

function texts<Key extends string>(body: unknown, ...keys: Key[]): Record<Key, string> {
  const given = (body ?? {}) as Record<string, unknown>;
  if (keys.some((key) => typeof given[key] !== 'string')) throw new ApiError('bad_request');
  return Object.fromEntries(keys.map((key) => [key, given[key]])) as Record<Key, string>;
}

@Controller()
export class BooksController {
  #database: Database;
  #send: Send | null;
  #served: string | null;
  #ledger: Reads | null;

  constructor(
    @Inject(Database) database: Database,
    @Inject(sendPending) send: Send | null,
    @Inject(servedTenant) served: string | null,
    @Inject(ledgerReads) ledger: Reads | null,
  ) {
    this.#database = database;
    this.#send = send;
    this.#served = served;
    this.#ledger = ledger;
  }

  @Post(routes.businessName)
  @HttpCode(200)
  @Needs(renameBooks)
  async rename(@Req() request: SignedInRequest, @Body() body: unknown): Promise<BusinessName> {
    const name = texts(body, 'name').name.trim();
    const renamed = await setBooksName(this.#database, request.session!.tenant, name, { by: { user: request.session!.user }, now: new Date() });
    if ('refused' in renamed) throw rejected(renamed);
    return { name };
  }

  @Get(routes.balanceDate)
  @Needs(changeBalanceDate)
  async balanceDate(@Req() request: SignedInRequest): Promise<BalanceDateChoice> {
    const found = await balanceDateChoice(this.#database, request.session!.tenant, new Date());
    if ('refused' in found) throw rejected(found);
    return found;
  }

  @Post(routes.balanceDatePlan)
  @HttpCode(200)
  @Needs(changeBalanceDate)
  async balanceDatePlan(@Req() request: SignedInRequest, @Body() body: unknown): Promise<BalanceDatePlan> {
    const planned = await planBalanceDate(this.#database, request.session!.tenant, askedBalanceDate(body), new Date());
    if ('refused' in planned) throw rejected(planned);
    return planned;
  }

  @Post(routes.balanceDate)
  @HttpCode(200)
  @Needs(changeBalanceDate)
  async chooseBalanceDate(@Req() request: SignedInRequest, @Body() body: unknown): Promise<BalanceDatePlan> {
    const { tenant, user, role } = request.session!;
    const asked = askedBalanceDate(body);
    if (asked.gst && !allowed(role, recordTaxRegistration)) throw new ApiError('forbidden');
    const done = await chooseBalanceDate(this.#database, tenant, asked, { by: { user }, now: new Date() });
    if ('refused' in done) throw rejected(done);
    return done;
  }

  @Post(routes.balanceDateApproval)
  @HttpCode(200)
  @Needs(changeBalanceDate)
  async approveBalanceDate(@Req() request: SignedInRequest): Promise<Record<string, never>> {
    const { tenant, user } = request.session!;
    await approveBalanceDate(this.#database, tenant, { by: { user }, now: new Date() });
    return {};
  }

  @Post(routes.balanceDateTakeBack)
  @HttpCode(200)
  @Needs(changeBalanceDate)
  async takeBackBalanceDate(@Req() request: SignedInRequest, @Body() body: unknown): Promise<Record<string, never>> {
    const { tenant, user, role } = request.session!;
    if (!allowed(role, recordTaxRegistration)) throw new ApiError('forbidden');
    const refusal = await takeBackBalanceDate(this.#database, tenant, texts(body, 'from').from, { by: { user }, now: new Date() });
    if (refusal) throw rejected(refusal);
    return {};
  }

  @Get(routes.accounts)
  @Needs(readAccounts)
  @Offered({ tool: 'list_accounts', description: 'The chart of accounts: code, name and type of each account. One that a role or payroll takes has reserved true, and one no longer in use, which takes no new entry, has stopped true.', input: input() })
  async accounts(@Req() request: SignedInRequest): Promise<Accounts> {
    const accounts = await listAccounts(this.#database, request.session!.tenant);
    return {
      accounts: accounts.map(({ code, name, type, reserved, stopped }) => ({ code, name, type, ...(reserved && { reserved }), ...(stopped && { stopped }) })),
    };
  }

  @Post(routes.accountsUse)
  @HttpCode(200)
  @Needs(importChart)
  async use(@Req() request: SignedInRequest, @Query() query: Params, @Body() body: unknown): Promise<AccountUsed> {
    const { tenant, user } = request.session!;
    const { code, inUse } = (body ?? {}) as Record<string, unknown>;
    if (typeof code !== 'string' || typeof inUse !== 'boolean') throw new ApiError('bad_request');
    const asked = { code, inUse, dryRun: flag(query.dryRun), by: { user }, now: new Date() };
    const done = await setInUse(this.#database, tenant, asked);
    if ('refused' in done) throw rejected(done);
    return done;
  }

  @Get(routes.accountRoles)
  @Needs(readAccounts)
  async roles(@Req() request: SignedInRequest): Promise<AccountRoles> {
    const { tenant } = request.session!;
    return { roles: await chosenRoles(this.#database, tenant), used: await usedCodes(this.#database, tenant) };
  }

  @Post(routes.accountRoles)
  @HttpCode(200)
  @Needs(changeAccountRoles)
  async chooseRole(@Req() request: SignedInRequest, @Body() body: unknown): Promise<AccountRoleChosen> {
    const { tenant, user } = request.session!;
    const { role, code } = (body ?? {}) as Record<string, unknown>;
    if (typeof role !== 'string' || !isAccountRole(role)) throw rejected(refused({ code: 'role', message: `a role is ${Object.keys(accountRoles).join(', ')}` }));
    const chosen = { role, code: typeof code === 'string' ? code : '' };
    const done = await setRole(this.#database, tenant, chosen, { by: { user }, now: new Date() });
    if (typeof done !== 'boolean') throw rejected(done);
    return { changed: done };
  }

  @Post(routes.accountsImport)
  @HttpCode(200)
  @Needs(importChart)
  async import(@Req() request: SignedInRequest, @Query() query: Params, @Body() body: unknown): Promise<Imported> {
    const { tenant, user } = request.session!;
    const options = { by: { user }, dryRun: flag(query.dryRun) };
    const done = await importAccounts(this.#database, tenant, file(body), options);
    if ('refused' in done) throw rejected(done);
    return done;
  }

  @Post(routes.accountsOffer)
  @HttpCode(200)
  @Needs(importChart)
  async offer(@Req() request: SignedInRequest, @Body() body: unknown): Promise<AccountOffer> {
    const done = await offerAccount(this.#database, request.session!.tenant, texts(body, 'name', 'type'));
    if ('refused' in done) throw rejected(done);
    return done;
  }

  @Post(routes.accountsAdd)
  @HttpCode(200)
  @Needs(importChart)
  async add(@Req() request: SignedInRequest, @Body() body: unknown): Promise<AccountAdded> {
    const { tenant, user } = request.session!;
    const { reportLine = null } = (body ?? {}) as Record<string, unknown>;
    if (reportLine !== null && typeof reportLine !== 'string') throw new ApiError('bad_request');
    const asked = { ...texts(body, 'code', 'name', 'type'), reportLine };
    const done = await addAccount(this.#database, tenant, asked, { by: { user }, now: new Date() });
    if ('refused' in done) throw rejected(done);
    return done;
  }

  @Post(routes.accountsChange)
  @HttpCode(200)
  @Needs(importChart)
  async change(@Req() request: SignedInRequest, @Body() body: unknown): Promise<AccountChanged> {
    const { tenant, user } = request.session!;
    const done = await changeAccount(this.#database, tenant, texts(body, 'code', 'name', 'type'), { by: { user }, now: new Date() });
    if ('refused' in done) throw rejected(done);
    return done;
  }

  @Post(routes.accountsStarter)
  @HttpCode(200)
  @Needs(importChart)
  async starter(@Req() request: SignedInRequest, @Query() query: Params, @Body() body: unknown): Promise<StarterAdded> {
    const { tenant, user } = request.session!;
    const { kind } = (body ?? {}) as Record<string, unknown>;
    if (!isStarterKind(kind)) throw new ApiError('bad_request');
    const done = await addStarterChart(this.#database, tenant, kind, { by: { user }, dryRun: flag(query.dryRun) });
    if ('refused' in done) throw rejected(done);
    return done;
  }

  @Get(routes.opening)
  @Needs(readOpening)
  async opening(@Req() request: SignedInRequest): Promise<Opening> {
    const { tenant } = request.session!;
    const gst = await openingGstView(this.#database, tenant);
    const moved = await openingGstMoved(this.#database, tenant);
    const corrected = await corrections(this.#database, tenant);
    return { opening: await openingEntry(this.#database, tenant), sends: this.#sends(tenant), gst, moved, corrected };
  }

  @Post(routes.openingGst)
  @HttpCode(200)
  @Needs(bookOpening)
  async settle(@Req() request: SignedInRequest, @Body() body: unknown): Promise<{ key: string }> {
    const { tenant, user } = request.session!;
    const { difference, from } = (body ?? {}) as { difference?: unknown; from?: unknown };
    if (typeof difference !== 'string' || !/^-?\d{1,18}$/.test(difference) || !isGstSource(from)) {
      throw new ApiError('bad_request');
    }
    const late = await requestedLate(this.#database, this.#ledger, tenant, undefined);
    const done = await saveOpeningGst(this.#database, tenant, BigInt(difference), from, { user }, late);
    if (typeof done !== 'string') throw rejected(done);
    await this.#send?.(tenant);
    return { key: done };
  }

  @Post(routes.openingGstBack)
  @HttpCode(200)
  @Needs(bookOpening)
  async takeBack(@Req() request: SignedInRequest, @Body() body: unknown): Promise<{ key: string }> {
    const { tenant, user } = request.session!;
    const { key } = (body ?? {}) as { key?: unknown };
    if (typeof key !== 'string') throw new ApiError('bad_request');
    const late = await requestedLate(this.#database, this.#ledger, tenant, undefined);
    const done = await takeBackOpeningGst(this.#database, tenant, key, { user }, late);
    if (typeof done !== 'string') throw rejected(done);
    await this.#send?.(tenant);
    return { key: done };
  }

  @Get(routes.waitingPostings)
  @Needs(readPostings)
  async waiting(@Req() request: SignedInRequest): Promise<WaitingPostings> {
    return { count: await overduePostings(this.#database, request.session!.tenant), minutes: overdueMinutes };
  }

  @Post(routes.opening)
  @HttpCode(200)
  @Needs(bookOpening)
  async book(
    @Req() request: SignedInRequest,
    @Query() query: Params,
    @Body() body: unknown,
  ): Promise<Opening | OpeningPlan> {
    const { tenant, user } = request.session!;
    const done = await submitOpening(this.#database, this.#send, {
      tenant,
      user,
      date: typeof query.date === 'string' ? query.date : '',
      bytes: file(body),
      difference: query.difference,
      dryRun: flag(query.dryRun),
    });
    if ('refused' in done) throw rejected(done);
    return 'opening' in done ? { ...done, sends: this.#sends(tenant) } : done;
  }

  #sends(tenant: string): boolean {
    return delivered(this.#served, tenant);
  }
}
