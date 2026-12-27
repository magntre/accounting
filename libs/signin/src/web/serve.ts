import { randomBytes } from 'node:crypto';
import { readdirSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Clock } from '../clock.ts';
import { clientAddress, type Proxies } from './client.ts';
import { RateLimit } from './limits.ts';
import {
  assetCaching,
  compressedType,
  encodingFor,
  isCallback,
  isLimited,
  isIndex,
  isPage,
  noncePlaceholder,
  postsForms,
  refusal,
  securityHeaders,
  startsSignIn,
  withoutEncoding,
  type Refusal,
} from './rules.ts';

type Request = IncomingMessage & { path: string };
type Response = ServerResponse & { locals: { nonce?: string } };
type Next = () => void;
export type Middleware<R extends Response = Response> = (request: Request, response: R, next: Next) => void;

export type Protection<R extends Response> = {
  origin: URL;
  mediaTypes: readonly string[];
  signInsPerAddress: number;
  apiPerAddress: number;
  proxies?: Proxies;
  now: Clock;
  refuse: (response: R, code: Refusal | 'too_many_requests') => void;
  turnedBack?: (response: R) => void;
};

const callbacksPerSignIn = 6;

export function protect<R extends Response>(protection: Protection<R>): Middleware<R> {
  const { origin, mediaTypes, signInsPerAddress, apiPerAddress, proxies, now, refuse, turnedBack } = protection;
  const starts = new RateLimit(signInsPerAddress, now);
  const callbacks = new RateLimit(signInsPerAddress * callbacksPerSignIn, now);
  const requests = new RateLimit(apiPerAddress, now);
  const forms = postsForms(mediaTypes);
  return (request, response, next) => {
    const nonce = randomBytes(16).toString('base64');
    for (const [name, value] of Object.entries(securityHeaders(nonce, forms))) response.setHeader(name, value);
    response.locals.nonce = nonce;
    const { host, origin: from, 'content-type': contentType } = request.headers;
    const refused = refusal({ method: request.method ?? '', host, origin: from, contentType }, origin, mediaTypes);
    if (refused) return refuse(response, refused);
    const returning = isCallback(request.path);
    const limit = returning ? callbacks : startsSignIn(request.method ?? '', request.path) ? starts : undefined;
    const address = clientAddress(request, proxies);
    const wait =
      (isLimited(request.path) ? requests.take(address) : 0) || (limit?.take(address) ?? 0);
    if (wait) {
      response.setHeader('Retry-After', wait);
      if (!returning) return refuse(response, 'too_many_requests');
      turnedBack?.(response);
      response.writeHead(303, { Location: '/signin?error=too_many_requests' }).end();
      return;
    }
    next();
  };
}

function page(index: string, framesFiles: boolean, only: (request: Request) => boolean): Middleware {
  return (request, response, next) => {
    if (!only(request)) return next();
    const nonce = response.locals.nonce ?? '';
    if (framesFiles) response.setHeader('Content-Security-Policy', securityHeaders(nonce, false, true)['Content-Security-Policy']!);
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(index.replaceAll(noncePlaceholder, nonce));
  };
}

function compressed(root: string): Middleware {
  const files = new Set(readdirSync(root, { recursive: true, encoding: 'utf8' }).map((file) => `/${file}`));
  return (request, response, next) => {
    const { path } = request;
    const type = compressedType(path);
    if (!type || !isPage(request.method ?? '', path)) return next();
    response.setHeader('Vary', 'Accept-Encoding');
    const accepted = String(request.headers['accept-encoding'] ?? '');
    const encoding = encodingFor(accepted, (suffix) => files.has(path + suffix));
    if (encoding) {
      response.setHeader('Content-Type', type);
      response.setHeader('Content-Encoding', encoding.name);
      request.url = path + encoding.suffix;
    }
    next();
  };
}

export type StaticHost = {
  use(middleware: Middleware): unknown;
  useStaticAssets(
    root: string,
    options: { index: false; redirect: false; setHeaders: (response: ServerResponse, path: string) => void },
  ): unknown;
};

export function serveInterface(host: StaticHost, { root, index }: { root: string; index: string }, framesFiles = false): void {
  host.use(page(index, framesFiles, (request) => isPage(request.method ?? '', request.path) && isIndex(request.path)));
  host.use(compressed(root));
  host.useStaticAssets(root, {
    index: false,
    redirect: false,
    setHeaders: (response, path) => response.setHeader('Cache-Control', assetCaching(withoutEncoding(path))),
  });
  host.use(page(index, framesFiles, (request) => isPage(request.method ?? '', request.path)));
}
