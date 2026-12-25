import 'reflect-metadata';
import type { IncomingMessage } from 'node:http';
import type { Server, ServerOptions } from 'node:https';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Database } from '../database/database.ts';
import { logged, type LedgerCalls } from '../ledger.ts';
import { sender } from '../outbox/sender.ts';
import { SignIn } from '../../../../libs/signin/src/flow.ts';
import { ApiError } from './errors.ts';
import type { Clock } from '../../../../libs/signin/src/clock.ts';
import { onlyFor } from '../books/submit-opening.ts';
import { RateLimit } from '../../../../libs/signin/src/web/limits.ts';
import { protect, serveInterface } from '../../../../libs/signin/src/web/serve.ts';
import { noteFailure, sendError, type Response } from './response.ts';
import { cookies } from '../signin/cookies.ts';
import { watchExpiry, type WebSettings } from './settings.ts';
import { WebModule } from './web.module.ts';

const mediaTypes = ['application/json', 'text/csv'];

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

export async function startWeb(
  settings: WebSettings,
  database: Database,
  log: Log,
  { now = Date.now, ledger, delivers = true }: { now?: Clock; ledger?: LedgerCalls; delivers?: boolean } = {},
): Promise<Web> {
  const signIn = new SignIn(database, { ...settings, cookies }, now);
  const ledgerLog = (line: string) => log(JSON.stringify({ ledger: line }));
  const app = await NestFactory.create<NestExpressApplication>(
    WebModule.register(
      database,
      signIn,
      new RateLimit(settings.apiPerSession, now),
      ledger && delivers ? onlyFor(settings.tenant, sender(database, ledger, ledgerLog)) : null,
      ledger ? logged(ledger, 'command=serve', ledgerLog) : null,
      settings.rates,
      settings.tenant,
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
  app.use(started(log, now));
  app.use(
    protect({
      origin: settings.origin,
      mediaTypes,
      signInsPerAddress: settings.signInPerAddress,
      now,
      refuse: (response: Response, code) => sendError(response, new ApiError(code)),
      turnedBack: (response) => noteFailure(response, 'too_many_requests', undefined),
    }),
  );
  serveInterface(app, settings);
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
