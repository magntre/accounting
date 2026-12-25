import type { IncomingMessage } from 'node:http';
import type { SignIn } from '../../../signin/src/flow.ts';
import type { BodyReader } from '../../../signin/src/web/bodies.ts';
import { ApiError, codeFor } from '../../../signin/src/web/errors.ts';
import { admit } from '../../../signin/src/web/guard.ts';
import type { Gate, RateLimit } from '../../../signin/src/web/limits.ts';
import { noteFailure, sendError, type Response } from '../../../signin/src/web/response.ts';
import { onward } from '../../../signin/src/web/rules.ts';
import type { Middleware } from '../../../signin/src/web/serve.ts';
import type { Session } from '../../../signin/src/sessions.ts';
import { listPage, signInPage, type List } from '../pages/views.ts';

export type Served = {
  app: string;
  style: string;
  signIn: Pick<SignIn, 'providers' | 'begin' | 'finish' | 'sessionKey' | 'session' | 'signOut'>;
  limit: RateLimit;
  lookups: Gate;
  form: BodyReader;
  list: (tenant: string) => Promise<List>;
  probe: () => Promise<unknown>;
};

type Request = IncomingMessage & { path: string; route?: { path: string }; body?: unknown };
type Route = (request: Request, response: Response) => Promise<void> | void;

function send(response: Response, status: number, type: string, body: string): void {
  response.statusCode = status;
  response.setHeader('Content-Type', `${type}; charset=utf-8`);
  response.end(body);
}

const page = (response: Response, body: string) => send(response, 200, 'text/html', body);

function move(response: Response, location: string, cookies: string[] = []): void {
  if (cookies.length) response.setHeader('Set-Cookie', cookies);
  response.statusCode = 303;
  response.setHeader('Location', location);
  response.end();
}

async function fields(request: Request, form: BodyReader): Promise<Record<string, string>> {
  await form(request);
  const sent = new URLSearchParams(Buffer.isBuffer(request.body) ? request.body.toString('utf8') : '');
  return Object.fromEntries([...sent].filter(([, value]) => value));
}

export function routes(served: Served): Middleware<Response> {
  const { app, style, signIn, limit, lookups, form, list, probe } = served;
  const look = (response: Response) => ({ app, style, nonce: response.locals.nonce ?? '' });

  async function signedIn(request: Request, response: Response): Promise<Session | undefined> {
    const admission = await admit(signIn, limit, lookups, request.headers.cookie, (role) => role === 'owner');
    if ('session' in admission) {
      const { tenant, user } = admission.session;
      response.locals.who = { tenant, user };
      return admission.session;
    }
    if (admission.refused === 'unauthorized') return void move(response, '/signin');
    if (admission.refused === 'too_many_requests') response.setHeader('Retry-After', admission.wait);
    return void sendError(response, new ApiError(admission.refused));
  }

  const table: Record<string, Route> = {
    'GET /healthz': async (_request, response) => {
      try {
        await probe();
      } catch (cause) {
        throw new ApiError('unavailable', { cause });
      }
      send(response, 200, 'application/json', '{"status":"ok"}');
    },
    'GET /signin': (request, response) => {
      const error = new URL(request.url ?? '/', 'https://unused').searchParams.get('error') ?? undefined;
      page(response, signInPage(look(response), signIn.providers(), error));
    },
    'POST /auth/signin': async (request, response) => {
      try {
        const { redirect, cookie } = await signIn.begin(await fields(request, form));
        response.setHeader('Set-Cookie', cookie);
        page(response, onward(redirect));
      } catch (error) {
        if (codeFor(error) !== 'provider_unavailable') throw error;
        noteFailure(response, 'provider_unavailable', error);
        move(response, '/signin?error=provider_unavailable');
      }
    },
    'GET /auth/callback': async (request, response) => {
      const { location, cookies, failure } = await signIn.finish(request.url ?? '/', request.headers.cookie);
      if (failure) noteFailure(response, failure.code, failure.error);
      response.setHeader('Set-Cookie', cookies);
      page(response, onward(location));
    },
    'POST /signout': async (request, response) => {
      const session = await signedIn(request, response);
      if (session) move(response, '/signin', [await signIn.signOut(session)]);
    },
    'GET /': async (request, response) => {
      const session = await signedIn(request, response);
      if (session) page(response, listPage(look(response), await list(session.tenant)));
    },
  };

  return (request, response) => {
    const { method = '', path } = request as Request;
    const name = `${method === 'HEAD' ? 'GET' : method} ${path}`;
    const route = Object.hasOwn(table, name) ? table[name] : undefined;
    if (!route) return sendError(response, new ApiError('not_found'));
    (request as Request).route = { path };
    Promise.resolve()
      .then(() => route(request as Request, response))
      .catch((error) => sendError(response, error));
  };
}
