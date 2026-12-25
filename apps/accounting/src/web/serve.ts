import 'reflect-metadata';
import type { IncomingMessage } from 'node:http';
import type { Server, ServerOptions } from 'node:https';
import type { AddressInfo } from 'node:net';
import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Database } from '../database/database.ts';
import { logged, type LedgerCalls } from '../ledger.ts';
import { sender } from '../outbox/sender.ts';
import { SignIn } from '../../../../libs/signin/src/flow.ts';
import { ApiError } from './errors.ts';
import { addressKey, RateLimit, type Clock } from './limits.ts';
import { sendError, type Response } from './response.ts';
import { cookies } from '../signin/cookies.ts';
import { assetCaching, isIndex, isPage, isSignIn, noncePlaceholder, refusal, securityHeaders } from './rules.ts';
import { watchExpiry, type WebSettings } from './settings.ts';
import { WebModule } from './web.module.ts';

export type Log = (line: string) => void;

export type Web = { app: INestApplication; port: number; close: () => Promise<void> };

type Request = IncomingMessage & { path: string; route?: { path: string } };
type Next = () => void;
type Middleware = (request: Request, response: Response, next: Next) => void;

function started(log: Log, now: Clock): Middleware {
  return (request, response, next) => {
    const from = now();
    response.locals.requestId = randomUUID();
    response.once('close', () => {
      const { requestId, who, error } = response.locals;
      const route = request.route?.path ?? '-';
      const status = response.writableFinished ? response.statusCode : 'aborted';
      log(JSON.stringify({ requestId, route, status, ms: now() - from, ...who, error: error?.class, code: error?.code, cause: error?.cause }));
    });
    next();
  };
}

function guarded(settings: WebSettings, limit: RateLimit): Middleware {
  return (request, response, next) => {
    const nonce = randomBytes(16).toString('base64');
    for (const [name, value] of Object.entries(securityHeaders(nonce))) response.setHeader(name, value);
    response.locals.nonce = nonce;
    const { host, origin, 'content-type': contentType } = request.headers;
    const refused = refusal({ method: request.method ?? '', host, origin, contentType }, settings.origin);
    if (refused) return sendError(response, new ApiError(refused));
    if (isSignIn(request.path)) {
      const wait = limit.take(addressKey(request.socket.remoteAddress ?? ''));
      if (wait) {
        response.setHeader('Retry-After', wait);
        return sendError(response, new ApiError('too_many_requests'));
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

export async function startWeb(
  settings: WebSettings,
  database: Database,
  log: Log,
  { now = Date.now, ledger }: { now?: Clock; ledger?: LedgerCalls } = {},
): Promise<Web> {
  const signIn = new SignIn(database, { ...settings, cookies }, now);
  const ledgerLog = (line: string) => log(JSON.stringify({ ledger: line }));
  const app = await NestFactory.create<NestExpressApplication>(
    WebModule.register(
      database,
      signIn,
      new RateLimit(settings.apiPerSession, now),
      ledger ? sender(database, ledger, ledgerLog) : null,
      ledger ? logged(ledger, 'command=serve', ledgerLog) : null,
      settings.rates,
    ),
    {
      logger: false,
      abortOnError: false,
      bodyParser: false,
      httpsOptions: {
        cert: settings.cert,
        key: settings.key,
        minVersion: 'TLSv1.3',
        requestTimeout: settings.requestSeconds * 1000,
        headersTimeout: settings.headersSeconds * 1000,
        connectionsCheckingInterval: 1000,
      } satisfies ServerOptions as object,
    },
  );
  app.disable('x-powered-by');
  const limit = new RateLimit(settings.signInPerAddress, now);
  app.use(started(log, now));
  app.use(guarded(settings, limit));
  app.use(page(settings.index, (request) => isPage(request.method ?? '', request.path) && isIndex(request.path)));
  app.useStaticAssets(settings.root, {
    index: false,
    redirect: false,
    setHeaders: (response, path) => response.setHeader('Cache-Control', assetCaching(path)),
  });
  app.use(page(settings.index, (request) => isPage(request.method ?? '', request.path)));
  app.useBodyParser('json', { limit: settings.jsonBytes });
  app.useBodyParser('raw', { type: 'text/csv', limit: settings.csvBytes });
  await app.listen(settings.port, settings.host);
  const server = app.getHttpServer() as Server;
  const unwatch = watchExpiry(settings.expires, now, (warning) => log(JSON.stringify({ warning })));
  return {
    app,
    port: (server.address() as AddressInfo).port,
    close: async () => {
      unwatch();
      const forced = setTimeout(() => server.closeAllConnections(), settings.requestSeconds * 1000);
      try {
        await app.close();
      } finally {
        clearTimeout(forced);
      }
    },
  };
}
