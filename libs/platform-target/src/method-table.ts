import type * as grpc from '@grpc/grpc-js';
import type { Claims } from './claims.ts';

export type MethodRules = { scopes: readonly string[]; dimensions?: readonly string[] };
export type MethodTable = Readonly<Record<string, MethodRules>>;
export type Permit = (object: Readonly<Record<string, string>>) => void;
export type Handler = (request: any, claims: Claims, permit: Permit) => Promise<object>;

export type Service = {
  definition: grpc.ServiceDefinition;
  handlers: Readonly<Record<string, Handler>>;
};

export function servedMethods(services: readonly Service[], table: MethodTable) {
  const served = services.flatMap(({ definition, handlers }) => {
    const unknown = Object.keys(handlers).find((name) => !Object.hasOwn(definition, name));
    if (unknown) throw new Error(`a handler for ${unknown}, which its service does not define`);
    return Object.entries(definition).map(([name, method]) => {
      const { path, requestStream, responseStream } = method;
      if (requestStream || responseStream) throw new Error(`${path}: streaming methods are not served`);
      if (!Object.hasOwn(handlers, name)) throw new Error(`${path}: no handler`);
      if (!Object.hasOwn(table, path) || table[path].scopes.length === 0) throw new Error(`${path}: no scope`);
      return { path, name, method, handler: handlers[name] };
    });
  });
  const unserved = Object.keys(table).find((path) => !served.some((method) => method.path === path));
  if (unserved) throw new Error(`${unserved}: in the method table and not served`);
  return served;
}

export function enforcedBy(table: MethodTable): Record<string, string[]> {
  const enforced = new Map<string, string[]>();
  for (const [path, { dimensions = [] }] of Object.entries(table)) {
    for (const dimension of dimensions) enforced.set(dimension, [...(enforced.get(dimension) ?? []), path]);
  }
  return Object.fromEntries(enforced);
}
