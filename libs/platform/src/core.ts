import { channelCredentials, loadService, unary } from './rpc.ts';
import type { Minted, MintRequest } from './token-source.ts';

export function connectCore({ address, ca, secret }: { address: string; ca: Buffer; secret: () => string }) {
  const Service = loadService(new URL('../proto/token.proto', import.meta.url), 'magntre.platform.v1.TokenService');
  const client = new Service(address, channelCredentials(ca));
  return {
    mint: async (request: MintRequest) => unary<Minted>(client, 'Mint', request, `Secret ${secret().trim()}`),
    close: () => client.close(),
  };
}
