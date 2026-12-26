import { once, type EventEmitter } from 'node:events';
import { constants } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http2';
import type { AddressInfo, Socket } from 'node:net';
import { createServer } from 'node:tls';
import * as grpc from '@grpc/grpc-js';
import { strictOptions } from '../../platform/src/index.ts';
import { callerError, checkOwnCertificate } from './certificates.ts';
import type { Log } from './log.ts';
import { enforcedBy, servedMethods, type Handler, type MethodTable, type Service } from './method-table.ts';
import { createRefusalLog } from './refusal-log.ts';
import type { Reason, Refusal } from './refusal.ts';
import { createVerifier, type VerifierOptions } from './verifier.ts';

const REASON_TRAILER = 'magntre-token-reason';
const HANDSHAKE_MS = 10_000;
const DRAIN_MS = 10_000;
const CONNECTIONS = 256;
const REQUEST_BYTES = 16 * 1024;
const MOST_REQUEST_BYTES = 4 * 1024 * 1024;
const LOCK_NOT_AVAILABLE = '55P03';
const STREAMS = 100;
const FEWEST_STREAMS = 4;
const SERVER_OPTIONS = {
  'grpc.max_connection_idle_ms': 5 * 60_000,
  'grpc.max_connection_age_ms': 30 * 60_000,
  'grpc.max_connection_age_grace_ms': 30_000,
  'grpc.enable_channelz': 0,
};

export type ListenerOptions = {
  port: number;
  host?: string;
  identity: { cert: Buffer; key: Buffer };
  callerCa: Buffer;
  tokens: Omit<VerifierOptions, 'enforced'>;
  table: MethodTable;
  services: readonly Service[];
  log: Log;
  requestBytes?: number;
  connections?: number;
};

export class CallError extends Error {
  code: grpc.status;
  trailers = new grpc.Metadata();

  constructor(code: grpc.status, message: string, trailers: Readonly<Record<string, string>> = {}) {
    super(message);
    this.code = code;
    for (const [name, value] of Object.entries(trailers)) this.trailers.set(name, value);
  }
}

class Refused extends Error {
  refusal: Refusal;

  constructor(refusal: Refusal) {
    super(refusal.reason);
    this.refusal = refusal;
  }
}

function statusOf(reason: Reason): grpc.status {
  if (reason === 'KEY_SET_UNAVAILABLE') return grpc.status.UNAVAILABLE;
  const denied = ['METHOD_NOT_LISTED', 'RESTRICTION_NOT_ENFORCED', 'RESTRICTED'];
  return denied.includes(reason) ? grpc.status.PERMISSION_DENIED : grpc.status.UNAUTHENTICATED;
}

function joinRepeatedAuthorization(_: unknown, headers: IncomingHttpHeaders, __: number, raw: string[]): void {
  const values = raw.filter((_, index) => index % 2 === 1 && raw[index - 1].toLowerCase() === 'authorization');
  if (values.length > 1) Object.assign(headers, { authorization: values });
}

function injectorFor(server: grpc.Server) {
  const injector = server.createConnectionInjector(grpc.ServerCredentials.createInsecure());
  const { http2Servers } = server as unknown as { http2Servers?: Map<EventEmitter, unknown> };
  const [http2Server, ...others] = http2Servers?.keys() ?? [];
  if (!http2Server || others.length > 0) {
    throw new Error('this gRPC release hides the HTTP/2 server, so repeated authorization headers would pass unseen');
  }
  http2Server.prependListener('stream', joinRepeatedAuthorization);
  return injector;
}

export function sizeOptions(bytes: number) {
  if (!Number.isInteger(bytes) || bytes < 1 || bytes > MOST_REQUEST_BYTES) {
    throw new Error(`requestBytes is a number of bytes up to ${MOST_REQUEST_BYTES}`);
  }
  const streams = Math.floor((STREAMS * REQUEST_BYTES) / bytes);
  return {
    'grpc.max_receive_message_length': bytes,
    'grpc.max_concurrent_streams': Math.min(STREAMS, Math.max(FEWEST_STREAMS, streams)),
  };
}

export async function startListener(options: ListenerOptions) {
  const { identity, callerCa, tokens, table, services, log } = options;
  const certificate = checkOwnCertificate(identity.cert);
  const methods = servedMethods(services, table);
  const sizes = sizeOptions(options.requestBytes ?? REQUEST_BYTES);
  const verifier = createVerifier({ ...tokens, enforced: enforcedBy(table) });
  const refusals = createRefusalLog(tokens.monotonicClock, log);

  function failure(method: string, error: unknown): Partial<grpc.StatusObject> {
    if (error instanceof Refused) {
      refusals.record(method, error.refusal);
      const metadata = new grpc.Metadata();
      metadata.set(REASON_TRAILER, error.refusal.reason);
      return { code: statusOf(error.refusal.reason), details: 'the token is refused', metadata };
    }
    if (error instanceof CallError) return { code: error.code, details: error.message, metadata: error.trailers };
    const locked = (error as { code?: unknown } | null)?.code === LOCK_NOT_AVAILABLE;
    log('call failed', { method, error: error instanceof Error ? error.name : typeof error, reason: locked ? 'lock' : undefined });
    if (locked) {
      return { code: grpc.status.UNAVAILABLE, details: 'try again in a moment' };
    }
    return { code: grpc.status.INTERNAL, details: 'the call failed' };
  }

  async function answer(method: string, handler: Handler, call: grpc.ServerUnaryCall<unknown, object>) {
    const deadline = Number(call.getDeadline());
    const result = await verifier.verify({
      authorization: call.metadata.get('authorization').map(String),
      method,
      leaf: call.getAuthContext().sslPeerCertificate?.raw,
      deadline,
    });
    if ('reason' in result) throw new Refused(result);
    return handler(call.request, result.claims, (object) => {
      const refused = result.permit(object);
      if (refused) throw new Refused(refused);
    });
  }

  const server = new grpc.Server({ ...SERVER_OPTIONS, ...sizes });
  for (const { path, name, method, handler } of methods) {
    const serve: grpc.handleUnaryCall<unknown, object> = (call, done) =>
      answer(path, handler, call).then(
        (response) => done(null, response),
        (error) => done(failure(path, error)),
      );
    server.addService({ [name]: method }, { [name]: serve });
  }
  const injector = injectorFor(server);

  const tls = createServer({
    ...strictOptions,
    ...identity,
    ca: callerCa,
    requestCert: true,
    rejectUnauthorized: false,
    secureOptions: constants.SSL_OP_NO_TICKET,
    ALPNProtocols: ['h2'],
    handshakeTimeout: HANDSHAKE_MS,
  });
  const sockets = new Set<Socket>();
  tls.maxConnections = options.connections ?? CONNECTIONS;
  tls.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  tls.on('drop', () => refusals.recordConnection('TOO_MANY_CONNECTIONS'));
  tls.on('tlsClientError', (error: NodeJS.ErrnoException, socket) => {
    refusals.recordConnection(error.code ?? 'HANDSHAKE_FAILED');
    socket.destroy();
  });
  tls.on('secureConnection', (socket) => {
    socket.on('error', () => socket.destroy());
    const peer = socket.getPeerCertificate(true);
    const error = peer?.raw ? callerError(peer, socket) : undefined;
    if (error === undefined) return injector.injectConnection(socket);
    refusals.recordConnection(error);
    socket.destroy();
  });

  await once(tls.listen(options.port, options.host), 'listening');
  log('listening', { certificateExpires: certificate.validTo });

  return {
    port: (tls.address() as AddressInfo).port,
    ready: verifier.ready,
    refused: refusals.counts,
    refusedConnections: refusals.connectionCounts,
    async stop(): Promise<void> {
      const closed = new Promise((resolve) => tls.close(resolve));
      injector.drain(DRAIN_MS);
      const force = setTimeout(() => sockets.forEach((socket) => socket.destroy()), DRAIN_MS);
      await closed;
      clearTimeout(force);
      injector.destroy();
      server.forceShutdown();
    },
  };
}
