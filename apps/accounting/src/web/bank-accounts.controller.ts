import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import {
  routes,
  type BankAccountAdded,
  type BankBalances,
  type BankMappingBody,
  type BankOwingBody,
  type NewBankAccountRequest,
} from '../../../../libs/api/src/routes.ts';
import { addBankAccount, bankAccounts, changeMapping, setCanOwe, type BankAccount } from '../bank/accounts.ts';
import { bankBalances } from '../bank/balances.ts';
import { judgeMapping, type Mapping } from '../bank/mapping.ts';
import { Database } from '../database/database.ts';
import type { Reads } from '../reports/trial-balance.ts';
import { ApiError, rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { addBankAccounts, changeBankAccounts, readBank } from './permissions.ts';
import { ledgerFailure } from './report-queries.ts';
import { ledgerReads } from './reports.controller.ts';
import type { SignedInRequest } from './session.controller.ts';

function fields(body: unknown): Partial<Record<keyof NewBankAccountRequest, unknown>> {
  if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
  if (typeof body !== 'object' || body === null) throw new ApiError('bad_request');
  return body;
}

function mappingOf(given: unknown): Mapping {
  const mapping = judgeMapping(Buffer.from(JSON.stringify(given ?? null)));
  if ('refused' in mapping) throw rejected(mapping);
  return mapping;
}

const optional = (given: unknown): given is string | undefined => given === undefined || typeof given === 'string';

@Controller()
export class BankAccountsController {
  #database: Database;
  #ledger: Reads | null;

  constructor(@Inject(Database) database: Database, @Inject(ledgerReads) ledger: Reads | null) {
    this.#database = database;
    this.#ledger = ledger;
  }

  async #found(tenant: string, id: string): Promise<BankAccount> {
    const account = (await bankAccounts(this.#database, tenant)).find((found) => found.id === id);
    if (!account) throw new ApiError('not_found');
    return account;
  }

  @Get(routes.bankBalances)
  @Needs(readBank)
  async balances(@Req() request: SignedInRequest): Promise<BankBalances> {
    try {
      return await bankBalances(this.#database, this.#ledger, request.session!.tenant, new Date());
    } catch (error) {
      throw ledgerFailure(error);
    }
  }

  @Post(routes.bankAccounts)
  @HttpCode(200)
  @Needs(addBankAccounts)
  async add(@Req() request: SignedInRequest, @Body() body: unknown): Promise<BankAccountAdded> {
    const { tenant, user } = request.session!;
    const { code, label, currency, firstDate, kind, mapping, canOwe } = fields(body);
    if (typeof code !== 'string' || typeof label !== 'string' || !optional(currency) || !optional(firstDate) || !optional(kind) || !(canOwe === undefined || typeof canOwe === 'boolean')) {
      throw new ApiError('bad_request');
    }
    const given = { code, label, currency, firstDate, kind, mapping: mappingOf(mapping), canOwe };
    const added = await addBankAccount(this.#database, tenant, given, { user });
    if ('refused' in added) throw rejected(added);
    return added;
  }

  @Get(routes.bankMapping)
  @Needs(readBank)
  async mapping(@Req() request: SignedInRequest, @Param('id') id: string): Promise<BankMappingBody> {
    return { mapping: (await this.#found(request.session!.tenant, id)).mapping };
  }

  @Post(routes.bankMapping)
  @HttpCode(200)
  @Needs(changeBankAccounts)
  async change(@Req() request: SignedInRequest, @Param('id') id: string, @Body() body: unknown): Promise<BankMappingBody> {
    const { tenant, user } = request.session!;
    const mapping = mappingOf(fields(body).mapping);
    const account = await this.#found(tenant, id);
    await changeMapping(this.#database, tenant, account.id, mapping, { user });
    return { mapping };
  }

  @Post(routes.bankOwing)
  @HttpCode(200)
  @Needs(changeBankAccounts)
  async owing(@Req() request: SignedInRequest, @Param('id') id: string, @Body() body: unknown): Promise<BankOwingBody> {
    const { tenant, user } = request.session!;
    const { canOwe } = fields(body) as Partial<Record<keyof BankOwingBody, unknown>>;
    if (typeof canOwe !== 'boolean') throw new ApiError('bad_request');
    const account = await this.#found(tenant, id);
    const problem = await setCanOwe(this.#database, tenant, account.id, canOwe, { user });
    if (problem) throw rejected(problem);
    return { canOwe };
  }
}
