import { channelCredentials, loadService, unary, type TokenSource } from '../../platform/src/index.ts';
import { ledgerClient } from './ledger.ts';

export function connectLedger({ address, ca }: { address: string; ca: Buffer }, token: TokenSource, target?: string) {
  const Service = loadService(new URL('../proto/ledger.proto', import.meta.url), 'magntre.ledger.v1.LedgerService');
  const client = new Service(address, channelCredentials(ca));
  const send = (method: string, request: object, authorization: string) =>
    unary(client, method, request, authorization);
  return { ...ledgerClient(send, token, target), close: () => client.close() };
}
