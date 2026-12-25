import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Server, ServerOptions } from 'node:https';
import type { AddressInfo } from 'node:net';
import type { Clock } from '../clock.ts';
import { ApiError } from './errors.ts';
import { noteFailure, sendError, type Response } from './response.ts';
import { protect, serveInterface, type StaticHost } from './serve.ts';
import { watchExpiry, type ServerSettings } from './settings.ts';

export type Log = (line: string) => void;

export type Host = StaticHost & {
  disable(setting: string): unknown;
  use(middleware: unknown): unknown;
  useBodyParser(parser: 'json', options: { limit: number }): unknown;
  listen(port: number, host: string): Promise<unknown>;
  getHttpServer(): unknown;
  close(): Promise<void>;
};

export type Web<App> = { app: App; port: number; close: () => Promise<void> };

export type Hosting<App> = {
  name: string;
  log: Log;
  now: Clock;
  mediaTypes: readonly string[];
  parsers?: (app: App) => void;
};

type Request = IncomingMessage & { route?: { path: string } };
type Next = () => void;

function started(log: Log, now: Clock) {
  return (request: Request, response: Response, next: Next) => {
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

export function hostOptions(settings: ServerSettings) {
  return {
    logger: false as const,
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
  };
}

export async function listenWeb<App extends Host>(app: App, settings: ServerSettings, hosting: Hosting<App>): Promise<Web<App>> {
  const { log, now, mediaTypes, parsers } = hosting;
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
  parsers?.(app);
  await app.listen(settings.port, settings.host);
  const server = app.getHttpServer() as Server;
  const unwatch = watchExpiry(hosting.name, settings.expires, now, (warning) => log(JSON.stringify({ warning })));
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
