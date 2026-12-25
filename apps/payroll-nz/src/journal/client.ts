import { status, type ServiceError } from '@grpc/grpc-js';
import { channelCredentials, loadService, unary, type TokenSource } from '../../../../libs/platform/src/index.ts';
import { answerOf, type Posting, type Response } from './posting.ts';
import type { Post } from './send.ts';

export const contract = () =>
  loadService(new URL('../../../../proto/magntre/payroll/v1/payroll.proto', import.meta.url), 'magntre.payroll.v1.PayrollService');

export type Send = (request: Posting, authorization: string) => Promise<Response>;

export function journalPost(send: Send, token: TokenSource, tenant: string): Post {
  const wanted = { target: 'accounting', tenant, methods: ['/magntre.payroll.v1.PayrollService/PostPayRun'] };
  const attempt = async (posting: Posting, fresh?: boolean): ReturnType<Post> => {
    const authorization = `Bearer ${await token(wanted, fresh)}`;
    return send(posting, authorization).then(answerOf, (error: Partial<ServiceError>) => {
      if (error.code === status.UNAUTHENTICATED && !fresh) return attempt(posting, true);
      const correctionNotTaken = error.code === status.UNIMPLEMENTED && posting.replaces !== undefined;
      const reason = correctionNotTaken ? 'UNIMPLEMENTED' : error.metadata?.get('magntre-refusal')[0];
      if (reason === undefined) throw error;
      return { state: 'NOT_SAVED', reason: String(reason) };
    });
  };
  return (posting) => attempt(posting);
}

export function connectAccounting({ address, ca }: { address: string; ca: Buffer }) {
  const client = new (contract())(address, channelCredentials(ca));
  const send: Send = (request, authorization) => unary<Response>(client, 'PostPayRun', request, authorization);
  return { send, close: () => client.close() };
}
