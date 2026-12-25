import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Server, ServerOptions } from 'node:https';
import type { AddressInfo, Socket } from 'node:net';
import type { Clock } from '../clock.ts';
import { fromProxy } from './client.ts';
import { ApiError } from './errors.ts';
import { addressKey, RateLimit } from './limits.ts';
import { noteFailure, sendError, type Response } from './response.ts';
import { protect, serveInterface, type StaticHost } from './serve.ts';
import { watchExpiry, type ServerSettings } from './settings.ts';

export type Log = (line: string) => void;

export type Host = StaticHost & {
  disable(setting: string): unknown;
  use(middleware: unknown): unknown;
  listen(port: number, host: string): Promise<unknown>;
  getHttpServer(): unknown;
  close(): Promise<void>;
};

export type Web<App> = { app: App; port: number; close: () => Promise<void> };

export type Hosting = {
  name: string;
  log: Log;
  now: Clock;
  mediaTypes: readonly string[];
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
      handshakeTimeout: settings.headersSeconds * 1000,
      connectionsCheckingInterval: 1000,
    } satisfies ServerOptions as object,
  };
}

function boundConnections(server: Server, settings: ServerSettings, log: Log, now: Clock): void {
  const open = new Map<string, number>();
  const reported = new RateLimit(1, now);
  server.maxConnections = settings.connections;
  server.prependListener('connection', (socket: Socket) => {
    const peer = socket.remoteAddress ?? '';
    if (fromProxy(peer, settings.proxies)) return;
    const address = addressKey(peer);
    const held = open.get(address) ?? 0;
    if (held >= settings.connectionsPerAddress) {
      if (!reported.take('')) log(JSON.stringify({ refused: 'connections' }));
      socket.destroy();
      return;
    }
    open.set(address, held + 1);
    socket.once('close', () => {
      const left = open.get(address)! - 1;
      if (left) open.set(address, left);
      else open.delete(address);
    });
  });
}

export async function listenWeb<App extends Host>(app: App, settings: ServerSettings, hosting: Hosting): Promise<Web<App>> {
  const { log, now, mediaTypes } = hosting;
  app.disable('x-powered-by');
  app.use(started(log, now));
  app.use(
    protect({
      origin: settings.origin,
      mediaTypes,
      signInsPerAddress: settings.signInPerAddress,
      apiPerAddress: settings.apiPerAddress,
      proxies: settings.proxies,
      now,
      refuse: (response: Response, code) => sendError(response, new ApiError(code)),
      turnedBack: (response) => noteFailure(response, 'too_many_requests', undefined),
    }),
  );
  serveInterface(app, settings);
  const server = app.getHttpServer() as Server;
  boundConnections(server, settings, log, now);
  await app.listen(settings.port, settings.host);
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
