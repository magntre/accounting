import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import { routes, type AssistantAllow, type AssistantAnswer, type AssistantRequest, type AssistantScope } from '../../../../libs/api/src/routes.ts';
import type { Keys } from '../../../../libs/signin/src/seal.ts';
import { allowAssistant, cancelAssistant, type Consent, type NotAllowed } from '../assistants/consent.ts';
import type { Assistants } from '../assistants/endpoints.ts';
import { Database } from '../database/database.ts';
import { authenticatorKeys, because, required, turnedDown } from './authenticator.controller.ts';
import { ApiError } from './errors.ts';
import { Needs } from './needs.ts';
import { allowAssistants, publicRoute } from './permissions.ts';
import type { Response } from './response.ts';
import type { SignedInRequest } from './session.controller.ts';

export const allowedAssistants = Symbol('assistants');

function answered(answer: AssistantAnswer | { refused: NotAllowed }): AssistantAnswer {
  if (!('refused' in answer)) return answer;
  const { refused } = answer;
  if (refused === 'not_found' || refused === 'bad_request') throw new ApiError(refused);
  if (refused === 'too_many_connections') throw new ApiError('refused', { details: [{ code: refused }] });
  throw turnedDown(refused);
}

@Controller()
export class AssistantsController {
  #database: Database;
  #keys: Keys | null;
  #access: Assistants | null;

  constructor(
    @Inject(Database) database: Database,
    @Inject(authenticatorKeys) keys: Keys | null,
    @Inject(allowedAssistants) access: Assistants | null,
  ) {
    this.#database = database;
    this.#keys = keys;
    this.#access = access;
  }

  #served(): Assistants {
    if (!this.#access) throw new ApiError('not_found');
    return this.#access;
  }

  #consent(id: string, request: SignedInRequest, response: Response): Consent {
    const access = this.#served();
    return { database: this.#database, access, request, response, id, session: request.session!, now: new Date() };
  }

  @Get(routes.assistantRequest)
  @Needs(publicRoute)
  arrive(@Param('request') id: string, @Res() response: Response): void {
    this.#served();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new ApiError('not_found');
    response.statusCode = 302;
    response.setHeader('Location', `/assistants/allow/${id}`);
    response.end();
  }

  @Get(routes.assistantRequestDetails)
  @Needs(allowAssistants)
  async details(
    @Param('request') id: string,
    @Req() request: SignedInRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AssistantRequest> {
    const asked = await this.#served().asked(request, response, id);
    if (!asked) throw new ApiError('not_found');
    return { ...asked, scopes: asked.scopes as AssistantScope[] };
  }

  @Post(routes.assistantRequestAllow)
  @HttpCode(200)
  @Needs(allowAssistants)
  async allow(
    @Param('request') id: string,
    @Req() request: SignedInRequest,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<AssistantAnswer> {
    const consent = this.#consent(id, request, response);
    const code = required(body);
    if (!this.#keys) throw because('authenticator_not_set_up');
    const { ticked } = body as Partial<AssistantAllow>;
    return answered(await allowAssistant(consent, this.#keys, { code, ticked }));
  }

  @Post(routes.assistantRequestCancel)
  @HttpCode(200)
  @Needs(allowAssistants)
  async cancel(
    @Param('request') id: string,
    @Req() request: SignedInRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AssistantAnswer> {
    return answered(await cancelAssistant(this.#consent(id, request, response)));
  }
}
