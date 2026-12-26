import { Body, Controller, Delete, Get, HttpCode, Inject, Post, Req } from '@nestjs/common';
import {
  routes,
  type Authenticator,
  type AuthenticatorRefusal,
  type Enrolled,
  type Enrolment,
  type RefusedCodesSeen,
  type Unlock,
} from '../../../../libs/api/src/routes.ts';
import {
  authenticatorState,
  finishEnrolment,
  lock,
  refusedCodes,
  seeRefusedCodes,
  startEnrolment,
  unlock,
  type Refusal,
} from '../../../../libs/signin/src/authenticator.ts';
import type { Keys } from '../../../../libs/signin/src/seal.ts';
import { base32, enrolmentUri } from '../../../../libs/signin/src/totp.ts';
import { Database } from '../database/database.ts';
import { instantOf } from '../dates.ts';
import { ApiError } from './errors.ts';
import { Needs } from './needs.ts';
import {
  confirmAuthenticator,
  dismissRefusedCodes,
  lockJournals,
  readAuthenticator,
  startAuthenticator,
  unlockJournals,
} from './permissions.ts';
import type { SignedInRequest } from './session.controller.ts';

export const authenticatorKeys = Symbol('authenticator keys');

function typed(body: unknown): string | undefined {
  if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
  const { code } = (body ?? {}) as { code?: unknown };
  if (code !== undefined && (typeof code !== 'string' || !code || code.length > 64)) throw new ApiError('bad_request');
  return code;
}

export function required(body: unknown): string {
  const code = typed(body);
  if (code === undefined) throw new ApiError('bad_request');
  return code;
}

function instant(body: unknown): Date {
  if (Buffer.isBuffer(body)) throw new ApiError('unsupported_media_type');
  const { through } = (body ?? {}) as Partial<Record<keyof RefusedCodesSeen, unknown>>;
  if (typeof through !== 'string' || instantOf(through) === undefined) throw new ApiError('bad_request');
  return new Date(through);
}

export const because = (code: AuthenticatorRefusal, value?: string) => new ApiError('refused', { details: [{ code, value }] });

export function turnedDown(refusal: Refusal): ApiError {
  if (refusal.refused === 'session_ended') return new ApiError('unauthorized');
  if (refusal.refused === 'wait') return because('code_wait', refusal.until.toISOString());
  return because(refusal.refused === 'wrong' ? 'code_wrong' : 'not_enrolled');
}

@Controller()
export class AuthenticatorController {
  #database: Database;
  #keys: Keys | null;

  constructor(@Inject(Database) database: Database, @Inject(authenticatorKeys) keys: Keys | null) {
    this.#database = database;
    this.#keys = keys;
  }

  #sealing(): Keys {
    if (!this.#keys) throw because('authenticator_not_set_up');
    return this.#keys;
  }

  @Get(routes.authenticator)
  @Needs(readAuthenticator)
  async state(@Req() request: SignedInRequest): Promise<Authenticator> {
    const state = await authenticatorState(this.#database, request.session!, new Date());
    const refused = await refusedCodes(this.#database, request.session!);
    return {
      setUp: this.#keys !== null,
      enrolled: state.enrolled,
      enrolWithoutCode: state.enrolWithoutCode,
      unlockedUntil: state.unlockedUntil?.toISOString() ?? null,
      waitUntil: state.waitUntil?.toISOString() ?? null,
      refusedCodes: refused && { count: refused.count, last: refused.last.toISOString() },
    };
  }

  @Post(routes.authenticatorEnrol)
  @HttpCode(200)
  @Needs(startAuthenticator)
  async enrol(@Req() request: SignedInRequest, @Body() body: unknown): Promise<Enrolment> {
    const session = request.session!;
    const started = await startEnrolment(this.#database, this.#sealing(), session, typed(body), new Date());
    if ('refused' in started) throw because(started.refused);
    const { secret } = started;
    return { secret: base32(secret), uri: enrolmentUri(secret, 'Magntre Accounting', session.name) };
  }

  @Post(routes.authenticatorConfirm)
  @HttpCode(200)
  @Needs(confirmAuthenticator)
  async confirm(@Req() request: SignedInRequest, @Body() body: unknown): Promise<Enrolled> {
    const code = required(body);
    const done = await finishEnrolment(this.#database, this.#sealing(), request.session!, code, new Date());
    if (typeof done !== 'string') throw because(done.refused === 'wrong' ? 'code_wrong' : done.refused);
    return { replaced: done === 'replaced' };
  }

  @Post(routes.authenticatorSeen)
  @HttpCode(204)
  @Needs(dismissRefusedCodes)
  async seen(@Req() request: SignedInRequest, @Body() body: unknown): Promise<void> {
    await seeRefusedCodes(this.#database, request.session!, instant(body), new Date());
  }

  @Post(routes.unlock)
  @HttpCode(200)
  @Needs(unlockJournals)
  async unlock(@Req() request: SignedInRequest, @Body() body: unknown): Promise<Unlock> {
    const done = await unlock(this.#database, this.#sealing(), request.session!, required(body), new Date());
    if ('refused' in done) throw turnedDown(done);
    return { unlockedUntil: done.until.toISOString() };
  }

  @Delete(routes.unlock)
  @HttpCode(204)
  @Needs(lockJournals)
  async lock(@Req() request: SignedInRequest): Promise<void> {
    await lock(this.#database, request.session!);
  }
}
