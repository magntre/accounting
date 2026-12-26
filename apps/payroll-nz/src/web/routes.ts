import type { IncomingMessage } from 'node:http';
import type { SignIn } from '../../../../libs/signin/src/flow.ts';
import type { Session } from '../../../../libs/signin/src/sessions.ts';
import type { BodyReader } from '../../../../libs/signin/src/web/bodies.ts';
import { ApiError } from '../../../../libs/signin/src/web/errors.ts';
import { admit } from '../../../../libs/signin/src/web/guard.ts';
import type { Gate, RateLimit } from '../../../../libs/signin/src/web/limits.ts';
import { sendError, type Response } from '../../../../libs/signin/src/web/response.ts';
import { isPage } from '../../../../libs/signin/src/web/rules.ts';
import type { Middleware } from '../../../../libs/signin/src/web/serve.ts';
import { allowed, isRole, type Permission } from '../access/permissions.ts';

export const anyone = 'anyone';
export const signedIn = 'signed-in';

export type Request = IncomingMessage & { path: string; route?: { path: string }; body?: unknown };

export type Route =
  | { needs: typeof anyone; act: (request: Request, response: Response) => Promise<void> }
  | { needs: typeof signedIn | Permission; act: (request: Request, response: Response, session: Session) => Promise<void> };

export type Gatekeeper = {
  signIn: Pick<SignIn, 'sessionKey' | 'session'>;
  limit: RateLimit;
  lookups: Gate;
  bodies: BodyReader;
};

export function json(response: Response, body: unknown, status = 200): void {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.end(JSON.stringify(body, (_key, value) => (typeof value === 'bigint' ? value.toString() : value)));
}

function allows(needs: typeof signedIn | Permission) {
  if (needs === signedIn) return isRole;
  return needs ? (role: string) => allowed(role, needs) : undefined;
}

async function open({ signIn, limit, lookups, bodies }: Gatekeeper, route: Route, request: Request, response: Response) {
  if (route.needs === anyone) {
    await bodies(request);
    return route.act(request, response);
  }
  const admission = await admit(signIn, limit, lookups, request.headers.cookie, allows(route.needs));
  if ('refused' in admission) {
    if (admission.refused === 'too_many_requests') response.setHeader('Retry-After', admission.wait);
    throw new ApiError(admission.refused);
  }
  const { tenant, user } = admission.session;
  response.locals.who = { tenant, user };
  await bodies(request);
  return route.act(request, response, admission.session);
}

export function dispatch(gatekeeper: Gatekeeper, table: Record<string, Route>): Middleware<Response> {
  return (incoming, response, next) => {
    const request = incoming as Request;
    const { method = '', path } = request;
    const name = `${method === 'HEAD' ? 'GET' : method} ${path}`;
    const route = Object.hasOwn(table, name) ? table[name] : undefined;
    if (!route) return isPage(method, path) ? next() : sendError(response, new ApiError('not_found'));
    request.route = { path };
    open(gatekeeper, route, request, response).catch((error) => sendError(response, error));
  };
}
