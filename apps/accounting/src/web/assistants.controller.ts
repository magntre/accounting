import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import { routes, type AssistantAllow, type AssistantAllowMore, type AssistantAnswer, type AssistantConnections, type AssistantRequest, type AssistantScope } from '../../../../libs/api/src/routes.ts';
import type { Keys } from '../../../../libs/signin/src/seal.ts';
import { held, isConnectionId, withdraw } from '../assistants/connections.ts';
import { allowAssistant, allowMore, cancelAssistant, refuseMore, type Consent, type NotAllowed } from '../assistants/consent.ts';
import type { Assistants } from '../assistants/endpoints.ts';
import { Database } from '../database/database.ts';
import { authenticatorKeys, because, required, turnedDown } from './authenticator.controller.ts';
import { ApiError } from './errors.ts';
import { Needs } from './needs.ts';
import { allowAssistants, publicRoute, readAssistants, withdrawAssistants } from './permissions.ts';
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
    const { ticked, levels } = body as Partial<AssistantAllow>;
    return answered(await allowAssistant(consent, this.#keys, { code, ticked, levels }));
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

  @Get(routes.assistantConnections)
  @Needs(readAssistants)
  async list(@Req() request: SignedInRequest): Promise<AssistantConnections> {
    const { tenant, user } = request.session!;
    const [connections, own] = await this.#database.withTenant(tenant, async (client) => {
      const now = new Date();
      return [await held(client, tenant, now), await held(client, tenant, now, { user })] as const;
    });
    const yours = new Set(own.map(({ id }) => id));
    return {
      address: this.#access?.resourceMetadata.resource ?? null,
      connections: connections.map(({ scopes, allowed, ends, ...connection }) => ({
        ...connection,
        yours: yours.has(connection.id),
        scopes: scopes as AssistantScope[],
        allowed: allowed.toISOString(),
        ends: ends.toISOString(),
      })),
    };
  }

  #more(id: string, request: SignedInRequest) {
    this.#served();
    if (!isConnectionId(id)) throw new ApiError('not_found');
    return { database: this.#database, session: request.session!, id, now: new Date() };
  }

  @Post(routes.assistantConnectionAllow)
  @HttpCode(204)
  @Needs(allowAssistants)
  async allowMore(@Param('id') id: string, @Req() request: SignedInRequest, @Body() body: unknown): Promise<void> {
    const more = this.#more(id, request);
    const code = required(body);
    if (!this.#keys) throw because('authenticator_not_set_up');
    const { levels } = body as Partial<AssistantAllowMore>;
    const { refused } = await allowMore(more, this.#keys, { code, levels });
    if (refused === 'not_found' || refused === 'bad_request') throw new ApiError(refused);
    if (refused) throw turnedDown(refused);
  }

  @Post(routes.assistantConnectionKeep)
  @HttpCode(204)
  @Needs(allowAssistants)
  async keep(@Param('id') id: string, @Req() request: SignedInRequest): Promise<void> {
    if (!(await refuseMore(this.#more(id, request)))) throw new ApiError('not_found');
  }

  @Delete(routes.assistantConnection)
  @HttpCode(204)
  @Needs(withdrawAssistants)
  async withdraw(@Param('id') id: string, @Req() request: SignedInRequest): Promise<void> {
    const { tenant, user } = request.session!;
    const withdrawal = { tenant, by: { user }, now: new Date(), why: 'by_user' as const };
    const withdrawn = isConnectionId(id) && (await this.#database.withTenant(tenant, (client) => withdraw(client, withdrawal, { id })));
    if (!withdrawn) throw new ApiError('not_found');
  }
}
