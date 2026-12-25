import { status } from '@grpc/grpc-js';
import { loadService } from '../../../../libs/platform/src/index.ts';
import { CallError, type Claims, type Log, type MethodTable, type Service } from '../../../../libs/platform-target/src/index.ts';
import type { Database } from '../database/database.ts';
import { importPull } from './feed-import.ts';
import { readPull, type FeedRefusal, type ImportRequest } from './feed.ts';

const proto = new URL('../../../../proto/magntre/bank/v1/bank.proto', import.meta.url);

export const bankMethods: MethodTable = {
  '/magntre.bank.v1.BankService/ImportLines': { scopes: ['accounting.bank_lines'] },
};

export const bankListener = { requestBytes: 4 * 1024 * 1024, connections: 16 };

function refusal({ refusal: { status: code, reason, message, at } }: FeedRefusal): CallError {
  return new CallError(status[code], message, {
    'magntre-refusal': reason,
    ...(at?.line !== undefined && { 'magntre-line': String(at.line) }),
    ...(at && { 'magntre-field': at.field }),
  });
}

export function bankService(database: Database, log: Log, now = () => new Date()): Service {
  return {
    definition: loadService(proto, 'magntre.bank.v1.BankService').service,
    handlers: {
      ImportLines: async (request: ImportRequest, { tenant, sub }: Claims) => {
        const pull = readPull(request, now());
        const result = 'refusal' in pull ? pull : await importPull(database, { tenant, sub }, pull);
        if ('refusal' in result) {
          log('bank lines refused', { tenant, sub, reason: result.refusal.reason });
          throw refusal(result);
        }
        log('bank lines taken', { tenant, sub, account: request.bank_account_id, ...result });
        return result;
      },
    },
  };
}
