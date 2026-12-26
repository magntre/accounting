import type { IncomingMessage } from 'node:http';
import { assistantAccess } from '../../../../libs/assistant-access/src/access.ts';
import type { Clock } from '../../../../libs/signin/src/clock.ts';
import { clientAddress, type Proxies } from '../../../../libs/signin/src/web/client.ts';
import { ApiError, errors } from '../../../../libs/signin/src/web/errors.ts';
import { gate, RateLimit } from '../../../../libs/signin/src/web/limits.ts';
import { noteFailure, type Response } from '../../../../libs/signin/src/web/response.ts';
import { hostAllowed, securityHeaders } from '../../../../libs/signin/src/web/rules.ts';
import type { Middleware } from '../../../../libs/signin/src/web/serve.ts';
import type { Database } from '../database/database.ts';
import { assistantStore, mayAssist } from './store.ts';

export type AssistantEndpoints = {
  origin: URL;
  clientHosts: string[];
  proxies?: Proxies;
  signInPerAddress: number;
  apiPerAddress: number;
};

const served = [
  { method: 'GET', path: /^\/oauth\/authorize(\/[A-Za-z0-9_-]+)?$/, starts: true },
  { method: 'GET', path: /^\/\.well-known\/oauth-authorization-server$/, starts: false },
  { method: 'GET', path: /^\/oauth\/jwks$/, starts: false },
  { method: 'POST', path: /^\/oauth\/token$/, starts: false },
  { method: 'POST', path: /^\/oauth\/revoke$/, starts: false },
];

const inAll = 10;
const lookupsAtOnce = 2;
const lookupsWaiting = 100;
const lookupPatience = 5_000;

const spoken = { wrong_host: 'invalid_request', too_many_requests: 'temporarily_unavailable' };

function refuse(response: Response, code: keyof typeof spoken): void {
  noteFailure(response, code, new ApiError(code));
  response.statusCode = errors[code].status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.end(JSON.stringify({ error: spoken[code] }));
}

export const consentPath = '/api/assistants/requests';

export type Assistants = ReturnType<typeof assistantAccess>;

export function assistants({ origin, clientHosts }: AssistantEndpoints, database: Database, now: Clock): Assistants {
  return assistantAccess({
    issuer: origin.origin,
    resourcePath: '/api/mcp',
    consentPath,
    scopes: ['books.reports', 'books.bank', 'books.prepare'],
    clientHosts,
    store: assistantStore(database, () => new Date(now()), gate(lookupsAtOnce, lookupsWaiting, lookupPatience)),
    active: (account) => mayAssist(database, account),
    failed: (error, response) => noteFailure(response as Response, 'internal', error),
  });
}

export function assistantEndpoints(settings: AssistantEndpoints, access: Assistants, now: Clock): Middleware<Response> {
  const { origin, proxies, signInPerAddress, apiPerAddress } = settings;
  const limits = (each: number) => ({ one: new RateLimit(each, now), all: new RateLimit(each * inAll, now) });
  const starting = limits(signInPerAddress);
  const other = limits(apiPerAddress);

  return (request, response, next) => {
    const found = served.find(({ method, path }) => method === request.method && path.test(request.path));
    if (!found) return next();
    for (const [name, value] of Object.entries(securityHeaders(response.locals.nonce ?? ''))) response.setHeader(name, value);
    (request as IncomingMessage & { route?: { path: string } }).route = { path: found.path.source };
    if (!hostAllowed(request.headers.host, origin)) return refuse(response, 'wrong_host');
    const { one, all } = found.starts ? starting : other;
    const wait = one.take(clientAddress(request, proxies)) || all.take('');
    if (wait) {
      response.setHeader('Retry-After', wait);
      return refuse(response, 'too_many_requests');
    }
    void access.handle(request, response);
  };
}
