import * as grpc from '@grpc/grpc-js';

export type Log = (event: string, fields: Readonly<Record<string, string | number | readonly string[] | undefined>>) => void;

export function described(error: unknown): { status?: string; message?: string } {
  if (!(error instanceof Error)) return {};
  const { code, details } = error as Error & { code?: unknown; details?: unknown };
  return {
    status: typeof code === 'number' ? grpc.status[code] : undefined,
    message: typeof details === 'string' ? details : error.message,
  };
}
