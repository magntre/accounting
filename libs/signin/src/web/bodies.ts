import type { IncomingMessage } from 'node:http';

type Request = IncomingMessage & { body?: unknown };

export type BodyLimits = { json: number; raw?: Record<string, number> };

const failed = (status: number) => Object.assign(new Error('body refused'), { status });

function received(request: Request, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (Number(request.headers['content-length'] ?? 0) > limit) return reject(failed(413));
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) reject(failed(413));
      else chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', () => reject(failed(400)));
    request.on('close', () => reject(failed(400)));
  });
}

function json(bytes: Buffer): unknown {
  const text = bytes.toString('utf8');
  if (!text) return {};
  if (!/^[\t\n\r ]*[{[]/.test(text)) throw failed(400);
  try {
    return JSON.parse(text);
  } catch {
    throw failed(400);
  }
}

export function bodyReader({ json: jsonLimit, raw = {} }: BodyLimits) {
  return async (request: Request): Promise<void> => {
    const { 'content-type': given, 'content-length': length, 'content-encoding': encoding, 'transfer-encoding': transfer } = request.headers;
    const type = given?.split(';')[0]!.trim().toLowerCase() ?? '';
    const limit = type === 'application/json' ? jsonLimit : Object.hasOwn(raw, type) ? raw[type] : undefined;
    if (limit === undefined || (length === undefined && transfer === undefined)) return;
    if (encoding && encoding.toLowerCase() !== 'identity') throw failed(415);
    const bytes = await received(request, limit);
    request.body = type === 'application/json' ? json(bytes) : bytes;
  };
}

export type BodyReader = ReturnType<typeof bodyReader>;

export type Pace = { bytesPerSecond: number; graceSeconds: number };

export function steadyBytes(request: Request, length: number, { bytesPerSecond, graceSeconds }: Pace, now = Date.now): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const bytes = Buffer.allocUnsafe(length);
    const from = now();
    let size = 0;
    const settle = (outcome: () => void) => {
      clearInterval(watch);
      outcome();
    };
    const fail = (status: number) => settle(() => reject(failed(status)));
    const watch = setInterval(() => {
      if (size < ((now() - from) / 1000 - graceSeconds) * bytesPerSecond) {
        fail(408);
        request.destroy();
      }
    }, 1000);
    request.on('data', (chunk: Buffer) => {
      if (size + chunk.length > length) return fail(413);
      size += chunk.copy(bytes, size);
    });
    request.on('end', () => (size === length ? settle(() => resolve(bytes)) : fail(400)));
    request.on('error', () => fail(400));
    request.on('close', () => fail(400));
  });
}
