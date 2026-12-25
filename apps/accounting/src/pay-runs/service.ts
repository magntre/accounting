import { status } from '@grpc/grpc-js';
import { loadService } from '../../../../libs/platform/src/index.ts';
import { CallError, type Claims, type Log, type MethodTable, type Service } from '../../../../libs/platform-target/src/index.ts';
import type { Database } from '../database/database.ts';
import { readPayRun, type PayRunRequest } from './run.ts';
import { takePayRun, type Refusal } from './take.ts';

const proto = new URL('../../../../proto/magntre/payroll/v1/payroll.proto', import.meta.url);

export const payRunMethods: MethodTable = {
  '/magntre.payroll.v1.PayrollService/PostPayRun': { scopes: ['accounting.payroll'] },
};

const refusals: Record<Refusal, [status, string]> = {
  NO_BOOKS: [status.FAILED_PRECONDITION, 'the books are not set up'],
  CURRENCY_MISMATCH: [status.FAILED_PRECONDITION, 'the books are kept in another currency'],
  BEFORE_OPENING: [status.FAILED_PRECONDITION, 'the opening balances hold this run'],
  ID_IN_USE: [status.ALREADY_EXISTS, 'the id is saved with other content'],
};

export function payRunService(database: Database, log: Log): Service {
  const { service: definition } = loadService(proto, 'magntre.payroll.v1.PayrollService');
  return {
    definition,
    handlers: {
      PostPayRun: async (request: PayRunRequest, { tenant, sub }: Claims) => {
        const refuse = (code: status, message: string, refusal: string) => {
          log('pay run refused', { tenant, sub, reason: refusal });
          return new CallError(code, message, { 'magntre-refusal': refusal });
        };
        const run = readPayRun(request);
        if ('refusal' in run) throw refuse(status.INVALID_ARGUMENT, run.field, run.refusal);
        if (run.replaces !== null) throw new CallError(status.UNIMPLEMENTED, 'a run cannot be replaced yet');
        const answer = await takePayRun(database, tenant, sub, run);
        if ('refusal' in answer) throw refuse(...refusals[answer.refusal], answer.refusal);
        const { state, reason, bookedDate } = answer;
        log('pay run taken', { tenant, sub, state, ...(reason && { reason }) });
        return { state: `POSTING_STATE_${state}`, reason, ...(bookedDate && { booked_date: bookedDate }) };
      },
    },
  };
}
