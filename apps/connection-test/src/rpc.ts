import { fileURLToPath } from 'node:url';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';

const files = ['token.proto', 'keys.proto', 'ledger.proto'].map((name) =>
  fileURLToPath(new URL(`../proto/${name}`, import.meta.url)),
);
const definition = protoLoader.loadSync(files, { keepCase: true, longs: String, defaults: true });
const loaded = grpc.loadPackageDefinition(definition) as any;

export const services = {
  token: loaded.magntre.platform.v1.TokenService,
  keys: loaded.magntre.platform.v1.KeyService,
  ledger: loaded.magntre.ledger.v1.LedgerService,
};

export function call<Response>(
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

export async function untilAvailable<Result>(attempt: () => Promise<Result>, seconds = 90): Promise<Result> {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    try {
      return await attempt();
    } catch (error) {
      const code = (error as grpc.ServiceError).code;
      if (code !== grpc.status.UNAVAILABLE || Date.now() > end) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}
