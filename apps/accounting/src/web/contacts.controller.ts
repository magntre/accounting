import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { routes, type ContactDetail, type ContactList } from '../../../../libs/api/src/routes.ts';
import { Database, isTenant as isUuid } from '../database/database.ts';
import { addContact, changeContact, findContact, listContacts, readDetails, visibleTo } from '../invoices/directory.ts';
import type { Refused } from '../refusal.ts';
import { ApiError, rejected } from './errors.ts';
import { Needs } from './needs.ts';
import { allowed, readContacts, writeContacts } from './permissions.ts';
import type { SignedInRequest } from './session.controller.ts';

const context = ({ session }: SignedInRequest) => ({ by: { user: session!.user }, now: new Date() });

function accepted<T extends object>(result: T | Refused): T {
  if (!('refused' in result)) return result;
  if (result.refused.some(({ code }) => code === 'no_contact')) throw new ApiError('not_found');
  throw rejected(result);
}

function json(body: unknown) {
  if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
  return body;
}

@Controller()
export class ContactsController {
  #database: Database;

  constructor(@Inject(Database) database: Database) {
    this.#database = database;
  }

  @Get(routes.contacts)
  @Needs(readContacts)
  list(@Req() request: SignedInRequest, @Query('search') search: unknown, @Query('after') after: unknown): Promise<ContactList> {
    if (search !== undefined && (typeof search !== 'string' || [...search].length > 200 || search.includes('\0'))) {
      throw new ApiError('bad_request');
    }
    if (after !== undefined && (typeof after !== 'string' || !isUuid(after))) throw new ApiError('bad_request');
    return listContacts(this.#database, request.session!.tenant, { search, after });
  }

  @Get(routes.contact)
  @Needs(readContacts)
  async one(@Req() request: SignedInRequest, @Param('id') id: string): Promise<ContactDetail> {
    const { tenant, role } = request.session!;
    const found = await findContact(this.#database, tenant, id);
    if (!found) throw new ApiError('not_found');
    return visibleTo(found, (permission) => allowed(role, permission));
  }

  @Post(routes.contacts)
  @HttpCode(200)
  @Needs(writeContacts)
  async add(@Req() request: SignedInRequest, @Body() body: unknown): Promise<{ id: string }> {
    const details = accepted(readDetails(json(body)));
    return accepted(await addContact(this.#database, request.session!.tenant, details, context(request)));
  }

  @Post(routes.contact)
  @HttpCode(200)
  @Needs(writeContacts)
  async change(@Req() request: SignedInRequest, @Param('id') id: string, @Body() body: unknown): Promise<{ id: string }> {
    const details = accepted(readDetails(json(body), true));
    const seen = (body as { changedAt?: unknown }).changedAt;
    if (typeof seen !== 'string' || !/^\d{1,19}$/.test(seen)) throw new ApiError('bad_request');
    return accepted(await changeContact(this.#database, request.session!.tenant, id, { seen, details }, context(request)));
  }
}
