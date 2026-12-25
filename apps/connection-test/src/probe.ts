import * as grpc from '@grpc/grpc-js';
import { channelCredentials, unary } from '../../../libs/platform/src/index.ts';

export const probeMethod = '/magntre.accounting.v1.ProbeService/Probe';

const serialize = (value: object) => Buffer.from(JSON.stringify(value));
const deserialize = (bytes: Buffer) => JSON.parse(bytes.toString());

export const probeDefinition = {
  Probe: {
    path: probeMethod,
    requestStream: false,
    responseStream: false,
    requestSerialize: serialize,
    requestDeserialize: deserialize,
    responseSerialize: serialize,
    responseDeserialize: deserialize,
  },
};

const Probe = grpc.makeGenericClientConstructor(probeDefinition, 'ProbeService');

export async function probe(address: string, ca: Buffer, token: string): Promise<{ tenant: string }> {
  const client = new Probe(address, channelCredentials(ca));
  try {
    return await unary<{ tenant: string }>(client, 'Probe', {}, `Bearer ${token}`);
  } finally {
    client.close();
  }
}
