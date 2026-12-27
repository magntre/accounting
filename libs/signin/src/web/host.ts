import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Server, ServerOptions } from 'node:https';
import type { AddressInfo, Socket } from 'node:net';
import type { Clock } from '../clock.ts';
import { clientAddress, fromProxy, type Proxies } from './client.ts';
import { ApiError, type ErrorCode } from './errors.ts';
import { addressKey, RateLimit } from './limits.ts';
import { noteFailure, sendError, type Response } from './response.ts';
import { isCallback, startsSignIn } from './rules.ts';
import { protect, serveInterface, type Middleware, type StaticHost } from './serve.ts';
import { serveRenewals, tlsOptions, type RenderedSettings, type ServerSettings } from './settings.ts';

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
  routes?: Middleware<Response>;
  open?: Middleware<Response>;
  bounded?: boolean;
  framesFiles?: boolean;
};

type Request = IncomingMessage & { path: string; route?: { path: string } };
type Next = () => void;

const logsAddress: Record<ErrorCode, boolean> = {
  bad_request: false,
  refused: false,
  unauthorized: true,
  forbidden: true,
  locked: true,
  wrong_origin: true,
  not_found: false,
  conflict: false,
  too_large: true,
  unsupported_media_type: true,
  wrong_host: true,
  too_many_requests: true,
  internal: false,
  unavailable: false,
  busy: false,
  reports_not_set_up: false,
  provider_unavailable: false,
};

function started(log: Log, now: Clock, proxies: Proxies | undefined) {
  return (request: Request, response: Response, next: Next) => {
    const from = now();
    response.locals.requestId = randomUUID();
    const client = clientAddress(request, proxies);
    const signing = isCallback(request.path) || startsSignIn(request.method ?? '', request.path);
    response.once('close', () => {
      const { requestId, who, error } = response.locals;
      const route = request.route?.path ?? '-';
      const status = response.writableFinished ? response.statusCode : 'aborted';
      const refused = error ? logsAddress[error.code as ErrorCode] : false;
      const address = signing || refused ? client : undefined;
      log(JSON.stringify({ requestId, route, status, ms: now() - from, address, ...who, error: error?.class, code: error?.code, cause: error?.cause }));
    });
    next();
  };
}

const deadlines = new WeakMap<IncomingMessage, NodeJS.Timeout>();

export function allow(request: IncomingMessage, response: { once(event: 'close', listener: () => void): unknown }, milliseconds: number): void {
  clearTimeout(deadlines.get(request));
  const timer = setTimeout(() => {
    if (!request.complete) request.socket.destroy();
  }, milliseconds);
  timer.unref();
  deadlines.set(request, timer);
  response.once('close', () => {
    if (request.complete) clearTimeout(timer);
  });
}

export function hostOptions(settings: RenderedSettings, longerSeconds = 0) {
  return {
    logger: false as const,
    abortOnError: false,
    bodyParser: false,
    httpsOptions: {
      ...tlsOptions(settings),
      requestTimeout: (settings.requestSeconds + longerSeconds) * 1000,
      headersTimeout: settings.headersSeconds * 1000,
      handshakeTimeout: settings.headersSeconds * 1000,
      connectionsCheckingInterval: 1000,
    } satisfies ServerOptions as object,
  };
}

function boundConnections(server: Server, settings: RenderedSettings, log: Log, now: Clock): void {
  const open = new Map<string, number>();
  const reported = new RateLimit(1, now);
  server.maxConnections = settings.connections;
  server.prependListener('connection', (socket: Socket) => {
    const peer = socket.remoteAddress ?? '';
    if (fromProxy(peer, settings.proxies)) return;
    const address = addressKey(peer);
    const held = open.get(address) ?? 0;
    if (held >= settings.connectionsPerAddress) {
      if (!reported.take(address)) log(JSON.stringify({ refused: 'connections', address }));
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

type Served =
  | [settings: ServerSettings, hosting: Hosting]
  | [settings: RenderedSettings, hosting: Hosting & Required<Pick<Hosting, 'routes'>>];

export async function listenWeb<App extends Host>(app: App, ...[settings, hosting]: Served): Promise<Web<App>> {
  const { log, now, mediaTypes, routes, open } = hosting;
  app.disable('x-powered-by');
  app.use(started(log, now, settings.proxies));
  if (open) app.use(open);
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
  if (routes) app.use(routes);
  if ('root' in settings) serveInterface(app, settings, hosting.framesFiles);
  const server = app.getHttpServer() as Server;
  boundConnections(server, settings, log, now);
  if (hosting.bounded) {
    server.prependListener('request', (request, response) => allow(request, response, settings.requestSeconds * 1000));
  }
  await app.listen(settings.port, settings.host);
  const unwatch = serveRenewals(hosting.name, server, settings, now, log);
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
