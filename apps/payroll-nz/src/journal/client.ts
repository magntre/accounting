import { status, type ServiceError } from '@grpc/grpc-js';
import { channelCredentials, loadService, unary, type TokenSource } from '../../../../libs/platform/src/index.ts';
import { answerOf, type Posting, type Response } from './posting.ts';
import type { Post } from './send.ts';

export const contract = () =>
  loadService(new URL('../../../../proto/magntre/payroll/v1/payroll.proto', import.meta.url), 'magntre.payroll.v1.PayrollService');

export type Send = (request: Posting, authorization: string) => Promise<Response>;

export function journalPost(send: Send, token: TokenSource, tenant: string): Post {
  const wanted = { target: 'accounting', tenant, methods: ['/magntre.payroll.v1.PayrollService/PostPayRun'] };
  const sent = async (posting: Posting, fresh?: boolean) => send(posting, `Bearer ${await token(wanted, fresh)}`);
  return async (posting) => {
    try {
      return answerOf(
        await sent(posting).catch((error: ServiceError) => {
          if (error.code !== status.UNAUTHENTICATED) throw error;
          return sent(posting, true);
        }),
      );
    } catch (error) {
      const reason = (error as Partial<ServiceError>).metadata?.get('magntre-refusal')[0];
      if (reason === undefined) throw error;
      return { state: 'NOT_SAVED', reason: String(reason) };
    }
  };
}

export function connectAccounting({ address, ca }: { address: string; ca: Buffer }) {
  const client = new (contract())(address, channelCredentials(ca));
  const send: Send = (request, authorization) => unary<Response>(client, 'PostPayRun', request, authorization);
  return { send, close: () => client.close() };
}
