import { status } from '@grpc/grpc-js';
import { loadService } from '../../../../libs/platform/src/index.ts';
import { CallError, type Claims, type Log, type MethodTable, type Service } from '../../../../libs/platform-target/src/index.ts';
import type { Database } from '../../../../libs/database/src/database.ts';
import { PayeeRefused, type PayeeField } from '../payees/payee.ts';
import { getPayees, registerPayee, type Payee, type PayeeState } from '../payees/store.ts';

const proto = new URL('../../../../proto/magntre/payment/v1/payment.proto', import.meta.url);
const most = 1000;

export const paymentMethods: MethodTable = {
  '/magntre.payment.v1.PaymentService/RegisterPayee': { scopes: ['payment.prepare'] },
  '/magntre.payment.v1.PaymentService/GetPayees': { scopes: ['payment.read'] },
};

export const paymentListener = { requestBytes: 4 * 1024 * 1024, connections: 16 };

const fields: Record<PayeeField, string> = { ref: 'payee_ref', name: 'name', refs: 'payee_refs' };
const states: Record<PayeeState, string> = {
  'not-registered': 'PAYEE_STATE_NOT_REGISTERED',
  'not-given': 'PAYEE_STATE_NOT_GIVEN',
};

function refusal(reason: string, message: string, field: string, line?: number): CallError {
  return new CallError(status.INVALID_ARGUMENT, message, {
    'magntre-refusal': reason,
    'magntre-field': field,
    ...(line === undefined ? {} : { 'magntre-line': String(line) }),
  });
}

export function paymentService(database: Database, pageOrigin: string, log: Log): Service {
  const answered = ({ ref, state }: Payee) => ({
    payee_ref: ref,
    state: states[state],
    account_ending: '',
    revised_at: '',
    page_url: state === 'not-registered' ? '' : `${pageOrigin}/payee?ref=${encodeURIComponent(ref)}`,
  });

  async function refusing<T>({ tenant, sub }: Claims, named: typeof fields, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof PayeeRefused)) throw error;
      log('payment request refused', { tenant, sub, field: named[error.field] });
      throw refusal('BAD_REQUEST', error.message, named[error.field], error.index);
    }
  }

  const { RegisterPayee, GetPayees } = loadService(proto, 'magntre.payment.v1.PaymentService').service;
  return {
    definition: { RegisterPayee: RegisterPayee!, GetPayees: GetPayees! },
    handlers: {
      RegisterPayee: (request: { payee_ref: string; name: string }, claims) =>
        refusing(claims, fields, async () => {
          const { tenant, sub } = claims;
          const payee = await registerPayee(database, tenant, sub, { ref: request.payee_ref, name: request.name });
          return { payee: answered(payee) };
        }),
      GetPayees: (request: { payee_refs: string[] }, claims) =>
        refusing(claims, { ...fields, ref: 'payee_refs' }, async () => {
          if (request.payee_refs.length > most) {
            throw refusal('TOO_MANY_LINES', `Ask for at most ${most} payees at once.`, 'payee_refs');
          }
          const payees = await getPayees(database, claims.tenant, request.payee_refs);
          return { payees: payees.map(answered) };
        }),
    },
  };
}
