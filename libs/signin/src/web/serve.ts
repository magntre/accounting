import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { addressKey, type RateLimit } from './limits.ts';
import { assetCaching, isIndex, isPage, isSignIn, noncePlaceholder, refusal, securityHeaders, type Refusal } from './rules.ts';

type Request = IncomingMessage & { path: string };
type Response = ServerResponse & { locals: { nonce?: string } };
type Next = () => void;
export type Middleware<R extends Response = Response> = (request: Request, response: R, next: Next) => void;

export type Protection<R extends Response> = {
  origin: URL;
  mediaTypes: readonly string[];
  signIns: RateLimit;
  refuse: (response: R, code: Refusal | 'too_many_requests') => void;
};

export function protect<R extends Response>({ origin, mediaTypes, signIns, refuse }: Protection<R>): Middleware<R> {
  return (request, response, next) => {
    const nonce = randomBytes(16).toString('base64');
    for (const [name, value] of Object.entries(securityHeaders(nonce))) response.setHeader(name, value);
    response.locals.nonce = nonce;
    const { host, origin: from, 'content-type': contentType } = request.headers;
    const refused = refusal({ method: request.method ?? '', host, origin: from, contentType }, origin, mediaTypes);
    if (refused) return refuse(response, refused);
    if (isSignIn(request.path)) {
      const wait = signIns.take(addressKey(request.socket.remoteAddress ?? ''));
      if (wait) {
        response.setHeader('Retry-After', wait);
        return refuse(response, 'too_many_requests');
      }
    }
    next();
  };
}

function page(index: string, only: (request: Request) => boolean): Middleware {
  return (request, response, next) => {
    if (!only(request)) return next();
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(index.replaceAll(noncePlaceholder, response.locals.nonce ?? ''));
  };
}

export type StaticHost = {
  use(middleware: Middleware): unknown;
  useStaticAssets(
    root: string,
    options: { index: false; redirect: false; setHeaders: (response: ServerResponse, path: string) => void },
  ): unknown;
};

export function serveInterface(host: StaticHost, { root, index }: { root: string; index: string }): void {
  host.use(page(index, (request) => isPage(request.method ?? '', request.path) && isIndex(request.path)));
  host.useStaticAssets(root, {
    index: false,
    redirect: false,
    setHeaders: (response, path) => response.setHeader('Cache-Control', assetCaching(path)),
  });
  host.use(page(index, (request) => isPage(request.method ?? '', request.path)));
}
