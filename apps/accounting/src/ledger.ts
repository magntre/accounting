import { status } from '@grpc/grpc-js';
import { connectLedger } from '../../../libs/ledger/src/index.ts';
import { connectCore, tokenSource } from '../../../libs/platform/src/index.ts';
import type { CreateLedger } from './books/setup.ts';
import { ledgerSettings, type Env } from './settings.ts';

export type Ledger = { createLedger: CreateLedger; close: () => void };
export const Ledger = Symbol('Ledger');

export function logged(createLedger: CreateLedger, log: (line: string) => void): CreateLedger {
  return async (tenant, externalId) => {
    const line = (outcome: string) => log(`ledger command=setup tenant=${tenant} method=CreateLedger status=${outcome}`);
    try {
      const id = await createLedger(tenant, externalId);
      line('OK');
      return id;
    } catch (error) {
      const { code } = error as { code?: number };
      line(status[code ?? status.UNKNOWN]);
      if (code !== status.PERMISSION_DENIED) throw error;
      throw new Error(`${(error as Error).message}: is this plugin granted ledger.ledgers for the tenant?`, {
        cause: error,
      });
    }
  };
}

export function connect(env: Env, log: (line: string) => void): Ledger {
  const settings = ledgerSettings(env);
  const core = connectCore(settings.core);
  const ledger = connectLedger(settings.ledger, tokenSource(core.mint));
  return {
    createLedger: logged(ledger.createLedger, log),
    close: () => {
      ledger.close();
      core.close();
    },
  };
}
