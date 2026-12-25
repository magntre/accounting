import { fileURLToPath } from 'node:url';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { checkWholeChain, strictContext } from './tls.ts';

export function loadService(proto: URL, name: string): grpc.ServiceClientConstructor {
  const definition = protoLoader.loadSync(fileURLToPath(proto), { keepCase: true, longs: String, enums: String, defaults: true });
  let found: any = grpc.loadPackageDefinition(definition);
  for (const part of name.split('.')) found = found[part];
  return found;
}

export function channelCredentials(ca: Buffer, client?: { cert: Buffer; key: Buffer }): grpc.ChannelCredentials {
  return grpc.credentials.createFromSecureContext(strictContext(ca, client), { checkServerIdentity: checkWholeChain });
}

export function unary<Response>(
  client: grpc.Client,
  method: string,
  request: object,
  authorization?: string,
): Promise<Response> {
  const metadata = new grpc.Metadata();
  if (authorization) metadata.set('authorization', authorization);
  return new Promise((resolve, reject) => {
    (client as any)[method](
      request,
      metadata,
      { deadline: Date.now() + 10_000 },
      (error: grpc.ServiceError | null, response: Response) => (error ? reject(error) : resolve(response)),
    );
  });
}
