import { status } from '@grpc/grpc-js';
import { loadService } from '../../../../libs/platform/src/index.ts';
import { CallError, type Claims, type Log, type MethodTable, type Service } from '../../../../libs/platform-target/src/index.ts';
import type { Database } from '../../../../libs/database/src/database.ts';
import { PersonRefused, type PersonField } from '../persons/person.ts';
import { getPeople, registerPerson, type Person, type PersonState } from '../persons/store.ts';

const proto = new URL('../../../../proto/magntre/filing/v1/filing.proto', import.meta.url);
const most = 1000;

export const filingMethods: MethodTable = {
  '/magntre.filing.v1.FilingService/RegisterPerson': { scopes: ['filing.pay'] },
  '/magntre.filing.v1.FilingService/GetPeople': { scopes: ['filing.read'] },
};

export const filingListener = { requestBytes: 4 * 1024 * 1024, connections: 16 };

const fields: Record<PersonField, string> = { ref: 'person_ref', name: 'name', refs: 'person_refs' };
const states: Record<PersonState, string> = {
  'not-registered': 'TAX_NUMBER_STATE_NOT_REGISTERED',
  'not-given': 'TAX_NUMBER_STATE_NOT_GIVEN',
};

function refusal(reason: string, message: string, field: string): CallError {
  return new CallError(status.INVALID_ARGUMENT, message, { 'magntre-refusal': reason, 'magntre-field': field });
}

export function filingService(database: Database, pageOrigin: string, log: Log): Service {
  const answered = ({ ref, state }: Person) => ({
    person_ref: ref,
    tax_number_state: states[state],
    number_ending: '',
    revised_at: '',
    page_url: state === 'not-registered' ? '' : `${pageOrigin}/person?ref=${encodeURIComponent(ref)}`,
  });

  async function refusing<T>({ tenant, sub }: Claims, named: typeof fields, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof PersonRefused)) throw error;
      log('filing request refused', { tenant, sub, field: named[error.field] });
      throw refusal('BAD_REQUEST', error.message, named[error.field]);
    }
  }

  const { RegisterPerson, GetPeople } = loadService(proto, 'magntre.filing.v1.FilingService').service;
  return {
    definition: { RegisterPerson: RegisterPerson!, GetPeople: GetPeople! },
    handlers: {
      RegisterPerson: (request: { person_ref: string; name: string }, claims) =>
        refusing(claims, fields, async () => {
          const { tenant, sub } = claims;
          const person = await registerPerson(database, tenant, sub, { ref: request.person_ref, name: request.name });
          return { person: answered(person) };
        }),
      GetPeople: (request: { person_refs: string[] }, claims) =>
        refusing(claims, { ...fields, ref: 'person_refs' }, async () => {
          if (request.person_refs.length > most) {
            throw refusal('TOO_MANY_LINES', `Ask for at most ${most} persons at once.`, 'person_refs');
          }
          const people = await getPeople(database, claims.tenant, request.person_refs);
          return { people: people.map(answered) };
        }),
    },
  };
}
