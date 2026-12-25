import { status } from '@grpc/grpc-js';
import { connectLedger, type ledgerClient } from '../../../libs/ledger/src/index.ts';
import { connectCore, tokenSource } from '../../../libs/platform/src/index.ts';
import { ledgerSettings, type Env } from './settings.ts';

export type LedgerCalls = ReturnType<typeof ledgerClient>;
export type Ledger = LedgerCalls & { close: () => void };
export const Ledger = Symbol('Ledger');

const methods = {
  createLedger: ['CreateLedger', 'ledger.ledgers'],
  createAccount: ['CreateAccount', 'ledger.accounts'],
  appendEntry: ['AppendEntry', 'ledger.post'],
  getEntry: ['GetEntry', 'ledger.read'],
  getBalance: ['GetBalance', 'ledger.read'],
  getTrialBalance: ['GetTrialBalance', 'ledger.read'],
  listAccountLines: ['ListAccountLines', 'ledger.read'],
} as const;

export function logged(ledger: LedgerCalls, fields: string, log: (line: string) => void): LedgerCalls {
  function wrap<Rest extends unknown[], Result>(
    name: keyof LedgerCalls,
    call: (tenant: string, ...rest: Rest) => Promise<Result>,
  ) {
    const [method, scope] = methods[name];
    return async (tenant: string, ...rest: Rest): Promise<Result> => {
      const line = (outcome: string) => log(`ledger ${fields} tenant=${tenant} method=${method} status=${outcome}`);
      try {
        const result = await call(tenant, ...rest);
        line('OK');
        return result;
      } catch (error) {
        const { code, message } = error as { code?: number; message: string };
        line(status[code ?? status.UNKNOWN]);
        if (code !== status.PERMISSION_DENIED) throw error;
        const hint = `is this plugin granted ${scope} for the tenant?`;
        throw Object.assign(new Error(`${message}: ${hint}`, { cause: error }), { code });
      }
    };
  }
  return {
    createLedger: wrap('createLedger', ledger.createLedger),
    createAccount: wrap('createAccount', ledger.createAccount),
    appendEntry: wrap('appendEntry', ledger.appendEntry),
    getEntry: wrap('getEntry', ledger.getEntry),
    getBalance: wrap('getBalance', ledger.getBalance),
    getTrialBalance: wrap('getTrialBalance', ledger.getTrialBalance),
    listAccountLines: wrap('listAccountLines', ledger.listAccountLines),
  };
}

export function connect(env: Env): Ledger {
  const settings = ledgerSettings(env);
  const core = connectCore(settings.core);
  const ledger = connectLedger(settings.ledger, tokenSource(core.mint));
  return {
    ...ledger,
    close: () => {
      ledger.close();
      core.close();
    },
  };
}
