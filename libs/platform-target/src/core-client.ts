import * as grpc from '@grpc/grpc-js';
import { channelCredentials, loadService, unary } from '../../platform/src/index.ts';
import type { Registration } from './registration.ts';

const KeyService = loadService(new URL('../proto/keys.proto', import.meta.url), 'magntre.platform.v1.KeyService');
const RegistryService = loadService(
  new URL('../proto/registry.proto', import.meta.url),
  'magntre.platform.v1.RegistryService',
);

export type TargetCore = {
  fetchKeys(): Promise<string>;
  register(registration: Registration): Promise<{ ignored_scopes: string[] }>;
  close(): void;
};

function secretHeader(secret: string): string {
  const value = secret.trim();
  if (!/^[A-Za-z0-9_-]{43}$/.test(value)) throw new Error('the secret file does not hold a secret of the core');
  return `Secret ${value}`;
}

export function connectTargetCore({ address, ca, secret }: { address: string; ca: Buffer; secret: () => string }): TargetCore {
  const credentials: grpc.ChannelCredentials = channelCredentials(ca);
  const keys = new KeyService(address, credentials);
  const registry = new RegistryService(address, credentials);
  return {
    fetchKeys: async () => (await unary<{ jwks: string }>(keys, 'GetKeys', {})).jwks,
    register: async (registration) => unary(registry, 'Register', registration, secretHeader(secret())),
    close() {
      keys.close();
      registry.close();
    },
  };
}
