import type { IncomingMessage } from 'node:http';
import type { Clock } from '../../../../libs/signin/src/clock.ts';
import { bodyReader } from '../../../../libs/signin/src/web/bodies.ts';
import { clientAddress } from '../../../../libs/signin/src/web/client.ts';
import { ApiError } from '../../../../libs/signin/src/web/errors.ts';
import { RateLimit } from '../../../../libs/signin/src/web/limits.ts';
import { noteFailure, sendError, type Response } from '../../../../libs/signin/src/web/response.ts';
import { hostAllowed, securityHeaders } from '../../../../libs/signin/src/web/rules.ts';
import type { Middleware } from '../../../../libs/signin/src/web/serve.ts';
import type { Database } from '../database/database.ts';
import type { AssistantEndpoints, Assistants } from './endpoints.ts';
import { reply, unreadable, type Reply } from './protocol.ts';
import { LookupsBusy, roleOf } from './store.ts';
import type { Toolbox } from './tools.ts';

export const mcpPath = '/api/mcp';
const metadataPath = '/.well-known/oauth-protected-resource';
const described = [metadataPath, `${metadataPath}${mcpPath}`];
const perMinute = 60;
const atOnce = 2;
const inAll = 10;
const largestBody = 32 * 1024;

type Request = IncomingMessage & { path: string; body?: unknown; route?: { path: string } };

function send(response: Response, { status, body }: Reply): void {
  response.statusCode = status;
  if (body) response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.end(body && JSON.stringify(body));
}

export function mcpEndpoint(
  { origin, proxies, apiPerAddress }: AssistantEndpoints,
  access: Assistants,
  database: Database,
  toolbox: Toolbox,
  now: Clock,
): Middleware<Response> {
  const addresses = new RateLimit(apiPerAddress, now);
  const everybody = new RateLimit(apiPerAddress * inAll, now);
  const connections = new RateLimit(perMinute, now);
  const running = new Map<string, number>();
  const read = bodyReader({ json: largestBody });
  const metadata = `${origin.origin}${metadataPath}${mcpPath}`;
  const challenge = `Bearer resource_metadata="${metadata}", scope="books.reports books.bank"`;

  const tooMany = (response: Response, wait: number) => {
    response.setHeader('Retry-After', wait);
    throw new ApiError('too_many_requests');
  };

  const unauthorized = (response: Response): never => {
    response.setHeader('WWW-Authenticate', challenge);
    throw new ApiError('unauthorized');
  };

  const holder = async (request: Request, response: Response) => {
    const token = /^Bearer ([A-Za-z0-9._~+/-]+=*)$/i.exec(request.headers.authorization ?? '')?.[1];
    const held = token ? await access.holder(token) : undefined;
    if (!held) return unauthorized(response);
    const wait = connections.take(held.connection);
    if (wait) tooMany(response, wait);
    const role = await roleOf(database, held.account);
    if (!role) return unauthorized(response);
    const [tenant, user] = held.account.split('.') as [string, string];
    return { tenant, user, role, scopes: held.scopes, connection: held.connection };
  };

  const answer = async (request: Request, response: Response) => {
    const caller = await holder(request, response);
    const { tenant, user, connection } = caller;
    const who: { tenant: string; user: string; connection: string; tool?: string } = { tenant, user, connection };
    response.locals.who = who;
    const busy = running.get(connection) ?? 0;
    if (busy >= atOnce) tooMany(response, 1);
    running.set(connection, busy + 1);
    try {
      const type = request.headers['content-type']?.split(';')[0]!.trim().toLowerCase();
      if (type !== 'application/json') throw new ApiError('unsupported_media_type');
      await read(request).catch((error: { status?: number }) => {
        if (error.status !== 400) throw error;
      });
      if (request.body === undefined || request.body === null) return send(response, unreadable());
      const served = toolbox(caller, (code, error) => noteFailure(response, code, error));
      const message = request.body as { method?: unknown; params?: { name?: unknown } };
      const called = message.method === 'tools/call' ? message.params?.name : undefined;
      if (served.tools.some(({ name }) => name === called)) who.tool = called as string;
      const header = (name: string) => request.headers[name] as string | undefined;
      const claimed = { version: header('mcp-protocol-version'), method: header('mcp-method'), name: header('mcp-name') };
      send(response, await reply(message, claimed, served));
    } finally {
      const left = running.get(connection)! - 1;
      if (left) running.set(connection, left);
      else running.delete(connection);
    }
  };

  const handle = async (request: Request, response: Response, resource: boolean) => {
    if (!hostAllowed(request.headers.host, origin)) throw new ApiError('wrong_host');
    const from = request.headers.origin;
    if (!resource && from !== undefined && from !== origin.origin) throw new ApiError('wrong_origin');
    const wanted = resource ? ['GET', 'HEAD'] : ['POST'];
    if (!wanted.includes(request.method ?? '')) {
      response.setHeader('Allow', wanted.join(', '));
      noteFailure(response, 'bad_request', undefined);
      return send(response, { status: 405 });
    }
    const wait = addresses.take(clientAddress(request, proxies)) || everybody.take('');
    if (wait) tooMany(response, wait);
    if (resource) return send(response, { status: 200, body: access.resourceMetadata });
    await answer(request, response);
  };

  return (request, response, next) => {
    const resource = described.includes(request.path);
    if (!resource && request.path !== mcpPath) return next();
    for (const [name, value] of Object.entries(securityHeaders(response.locals.nonce ?? ''))) response.setHeader(name, value);
    (request as Request).route = { path: request.path };
    void handle(request, response, resource).catch((error: unknown) => {
      sendError(response, error instanceof LookupsBusy ? new ApiError('unavailable', { cause: error }) : error);
    });
  };
}
